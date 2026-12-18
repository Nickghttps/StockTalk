// StockTalk — servidor (Node >= 20 + Express, sem build step).
//
// App de estoque para pequenas empresas: produtos, entrada/saída em
// poucos cliques e um painel que explica em português simples o que
// vai acabar, o que está parado e o que está vencendo.
//
// - GET /     -> public/landing.html (página pública)
// - GET /app  -> public/app.html (o app)
// - API JSON em /api/*, erros sempre { error: "mensagem em PT-BR" }.
// - Conta por empresa, dados isolados; planos com limites de verdade
//   (teste 30 produtos/1 usuário, essencial 300/2, profissional 2000/5).
// - Armazenamento: Postgres se DATABASE_URL, senão JSON local (lib/store.js).
// - Login e-mail OU celular + senha (scrypt) e Google opcional (lib/auth.js).
// Nenhuma credencial no código: tudo vem de variáveis de ambiente.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';

import {
  PLANS, storageMode, initStore, newId, now,
  createCompany, getCompanyById, updateCompany,
  createUser, getUserById, getUserByEmail, getUserByPhone, listUsers, deleteUser,
  createProduct, getProduct, listProducts, countProducts, updateProduct, deleteProduct,
  createMovement, listMovements, listAllMovements,
} from './lib/store.js';
import {
  SESSION_COOKIE, OAUTH_COOKIE,
  hashPassword, verifyPasswordOrDummy,
  parseCookies, startSession, clearCookie, parseSessionToken, setCookie,
  rateLimit, isGoogleAuthConfigured, googleRedirectUri,
  createOAuthState, parseOAuthStateCookie, buildGoogleAuthUrl, exchangeCodeForProfile,
} from './lib/auth.js';
import { parseProductsCsv, productsToCsv, parseNumber, parseDate } from './lib/csv.js';
import { buildDashboard } from './lib/insights.js';
import { buildStockWorkbook, exportFileName } from './lib/excel.js';
import { MSG } from './lib/messages.js';

const siteDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(siteDir, 'public');
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.set('trust proxy', 1); // atrás do proxy do Render (IP real p/ rate limit)
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' })); // logo base64 até ~300 KB cabe folgado

// ------------------------------------------------------------------ helpers
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const normalizeText = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail = (v) => str(v, 160).toLowerCase();

// Celular -> forma única "+<país><número>", só dígitos depois do +.
// Aceita brasileiro com ou sem +55 ("(32) 99999-9999", "32 99999-9999",
// "+55 32 99999-9999", "0055...") e internacional com + ou 00 na frente.
// Sem código do país, assume Brasil: DDD (2 dígitos, sem zero) + número
// de 8 ou 9 dígitos (9 dígitos começando com 9, como celular daqui).
// Retorna null se não parecer um número válido.
function normalizePhone(raw) {
  const text = String(raw ?? '').trim();
  if (!text || /[a-zA-Z]/.test(text)) return null;
  const hasPlus = text.startsWith('+');
  let digits = text.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (!hasPlus && digits.length >= 11 && digits.length <= 12 && digits.startsWith('0')) {
    digits = digits.slice(1); // zero de tronco: 0 + DDD + número
  }
  if (!hasPlus && !String(raw).trim().startsWith('00')) {
    // Sem código do país: precisa ser DDD + número brasileiro.
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
    else if (!(digits.length >= 12 && digits.length <= 13 && digits.startsWith('55'))) return null;
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  if (digits.startsWith('55')) {
    const rest = digits.slice(2);
    if (rest.length !== 10 && rest.length !== 11) return null;
    if (rest[0] === '0') return null; // DDD não começa com zero
    if (rest.length === 11 && rest[2] !== '9') return null; // celular BR tem 9 na frente
  }
  return `+${digits}`;
}

// O identificador de login pode vir em `login`, `email` ou `phone`
// (compatibilidade). Com @ é e-mail; senão tenta celular.
// Retorna { email, phone } com um dos dois preenchido, ou null.
function parseLoginId(body) {
  const raw = str(body?.login ?? body?.email ?? body?.phone, 160);
  if (!raw) return null;
  if (raw.includes('@')) {
    const email = cleanEmail(raw);
    return EMAIL_RE.test(email) ? { email, phone: '' } : null;
  }
  const phone = normalizePhone(raw);
  return phone ? { email: '', phone } : null;
}

const findUserByLoginId = (loginId) =>
  (loginId.email ? getUserByEmail(loginId.email) : getUserByPhone(loginId.phone));

function requireLoginPassword(body) {
  const loginId = parseLoginId(body);
  const password = String(body?.password ?? '');
  if (!loginId) fail(400, MSG.identificadorInvalido);
  if (password.length < 6) fail(400, MSG.senhaCurta);
  return { ...loginId, password };
}

// Número >= 0 vindo do JSON (aceita "12,5" também). undefined = não enviado.
function numField(value, campo, { round = round2 } = {}) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = parseNumber(value);
  if (n == null || n < 0) fail(400, MSG.numeroInvalido(campo));
  return round(n);
}

function dateField(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const parsed = parseDate(value);
  if (!parsed) fail(400, MSG.validadeInvalida);
  return parsed;
}

const EMPTY_PROFILE = {
  logo: '', sector: '', city: '', state: '', whatsapp: '', description: '', color: '',
};

function sanitizeProfile(input, current = EMPTY_PROFILE) {
  const profile = { ...EMPTY_PROFILE, ...current };
  if (!input || typeof input !== 'object') return profile;
  for (const field of ['sector', 'city', 'state', 'whatsapp']) {
    if (input[field] !== undefined) profile[field] = str(input[field], 80);
  }
  if (input.description !== undefined) profile.description = str(input.description, 500);
  if (input.color !== undefined) {
    const color = str(input.color, 20);
    if (color && !/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color)) {
      fail(400, MSG.corInvalida);
    }
    profile.color = color;
  }
  if (input.logo !== undefined) {
    const logo = String(input.logo ?? '').trim();
    if (logo) {
      const isDataImage = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo);
      let isHttps = false;
      try { isHttps = new URL(logo).protocol === 'https:'; } catch { isHttps = false; }
      // ~300 KB de imagem viram ~400 mil caracteres em base64.
      if ((!isDataImage && !isHttps) || logo.length > 420000) fail(400, MSG.logoInvalida);
    }
    profile.logo = logo;
  }
  return profile;
}

// ---- formatos públicos (nunca expõem hash de senha) ----
async function publicCompany(company) {
  const [products, users] = await Promise.all([
    countProducts(company.id),
    listUsers(company.id),
  ]);
  return {
    id: company.id,
    name: company.name,
    email: company.email || '',
    phone: company.phone || '',
    plan: company.plan,
    profile: { ...EMPTY_PROFILE, ...(company.profile || {}) },
    limits: PLANS[company.plan] || PLANS.teste,
    usage: { products, users: users.length },
    createdAt: company.createdAt,
  };
}

const publicUser = (user) => ({
  id: user.id, name: user.name, email: user.email || '', phone: user.phone || '',
  role: user.role, createdAt: user.createdAt,
});

const publicMovement = (m) => ({
  id: m.id, productId: m.productId, productName: m.productName,
  type: m.type, quantity: m.quantity, delta: m.delta,
  balanceAfter: m.balanceAfter, reason: m.reason, note: m.note,
  userName: m.userName, createdAt: m.createdAt,
});

// ------------------------------------------------------------------ sessão
const requireAuth = wrap(async (req, res, next) => {
  const session = parseSessionToken(parseCookies(req)[SESSION_COOKIE]);
  if (!session) fail(401, MSG.naoLogado);
  const [company, user] = await Promise.all([
    getCompanyById(session.companyId),
    getUserById(session.userId),
  ]);
  if (!company || !user || user.companyId !== company.id) fail(401, MSG.naoLogado);
  req.company = company;
  req.user = user;
  next();
});

const requireOwner = (req, res, next) => {
  if (req.user.role !== 'owner') {
    return res.status(403).json({ error: MSG.somenteDono });
  }
  return next();
};

const authLimiter = rateLimit({ max: 20, windowMs: 15 * 60 * 1000 });

// ------------------------------------------------------------------ conta
app.get('/api/auth/providers', (req, res) => {
  res.json({ google: isGoogleAuthConfigured() });
});

app.post('/api/auth/register', authLimiter, wrap(async (req, res) => {
  const companyName = str(req.body?.companyName, 120);
  if (!companyName) fail(400, MSG.nomeEmpresaObrigatorio);
  const { email, phone, password } = requireLoginPassword(req.body);
  if (await findUserByLoginId({ email, phone })) fail(409, MSG.identificadorJaCadastrado);

  const profile = sanitizeProfile(req.body?.profile);
  const company = await createCompany({
    id: newId(), name: companyName, email, phone, plan: 'teste',
    profile, createdAt: now(),
  });
  const owner = await createUser({
    id: newId(), companyId: company.id,
    name: str(req.body?.name || req.body?.ownerName, 120) || companyName,
    email, phone, passwordHash: hashPassword(password), role: 'owner', createdAt: now(),
  });
  startSession(req, res, { companyId: company.id, userId: owner.id, role: 'owner' });
  res.status(201).json({ company: await publicCompany(company), user: publicUser(owner) });
}));

app.post('/api/auth/login', authLimiter, wrap(async (req, res) => {
  const loginId = parseLoginId(req.body);
  const password = String(req.body?.password ?? '');
  const user = loginId ? await findUserByLoginId(loginId) : null;
  if (!verifyPasswordOrDummy(password, user?.passwordHash)) {
    fail(401, MSG.loginIncorreto);
  }
  const company = await getCompanyById(user.companyId);
  if (!company) fail(401, MSG.loginIncorreto);
  startSession(req, res, { companyId: company.id, userId: user.id, role: user.role });
  res.json({ company: await publicCompany(company), user: publicUser(user) });
}));

app.post('/api/auth/logout', (req, res) => {
  clearCookie(req, res, SESSION_COOKIE);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, wrap(async (req, res) => {
  res.json({ company: await publicCompany(req.company), user: publicUser(req.user) });
}));

app.put('/api/auth/profile', requireAuth, wrap(async (req, res) => {
  const patch = {};
  if (req.body?.name !== undefined) {
    const name = str(req.body.name, 120);
    if (!name) fail(400, MSG.nomeEmpresaObrigatorio);
    patch.name = name;
  }
  if (req.body?.profile !== undefined) {
    patch.profile = sanitizeProfile(req.body.profile, req.company.profile);
  }
  const company = await updateCompany(req.company.id, patch);
  res.json({ company: await publicCompany(company) });
}));

// ---- Google OAuth ----
app.get('/auth/google', (req, res) => {
  if (!isGoogleAuthConfigured()) {
    return res.redirect('/app?auth_error=google_nao_configurado');
  }
  const { data, cookieValue } = createOAuthState();
  setCookie(req, res, OAUTH_COOKIE, cookieValue, 10 * 60);
  return res.redirect(buildGoogleAuthUrl(googleRedirectUri(req), data));
});

app.get('/auth/google/callback', wrap(async (req, res) => {
  const back = (code) => res.redirect(`/app?auth_error=${code}`);
  if (!isGoogleAuthConfigured()) return back('google_nao_configurado');
  if (req.query.error) return back('google_cancelado');

  const saved = parseOAuthStateCookie(parseCookies(req)[OAUTH_COOKIE]);
  clearCookie(req, res, OAUTH_COOKIE);
  const code = str(req.query.code, 500);
  if (!saved || !code || req.query.state !== saved.state) return back('google_falhou');

  let profile;
  try {
    profile = await exchangeCodeForProfile(code, googleRedirectUri(req), saved.nonce);
  } catch (err) {
    return back(err.message === 'email_nao_verificado' ? 'email_nao_verificado' : 'google_falhou');
  }

  // Mesma conta pelo e-mail verificado: se já existe usuário (dono ou
  // equipe), entra na empresa dele; senão cria empresa no plano teste
  // com senha aleatória inutilizável (entra pelo Google).
  let user = await getUserByEmail(profile.email);
  if (!user) {
    const fallbackName = profile.email.split('@')[0] || 'Minha empresa';
    const company = await createCompany({
      id: newId(), name: profile.name || fallbackName, email: profile.email,
      plan: 'teste', profile: { ...EMPTY_PROFILE }, createdAt: now(),
    });
    try {
      user = await createUser({
        id: newId(), companyId: company.id, name: profile.name || fallbackName,
        email: profile.email,
        passwordHash: hashPassword(crypto.randomBytes(32).toString('hex')),
        role: 'owner', createdAt: now(),
      });
    } catch {
      user = await getUserByEmail(profile.email); // corrida: outra criação venceu
      if (!user) return back('google_falhou');
    }
  }
  startSession(req, res, { companyId: user.companyId, userId: user.id, role: user.role });
  return res.redirect('/app');
}));

// ------------------------------------------------------------------ equipe
app.get('/api/users', requireAuth, wrap(async (req, res) => {
  const users = await listUsers(req.company.id);
  res.json({ users: users.map(publicUser) });
}));

app.post('/api/users', requireAuth, requireOwner, wrap(async (req, res) => {
  const name = str(req.body?.name, 120);
  if (!name) fail(400, MSG.nomeObrigatorio);
  const { email, phone, password } = requireLoginPassword(req.body);
  const limits = PLANS[req.company.plan] || PLANS.teste;
  const users = await listUsers(req.company.id);
  if (users.length >= limits.users) fail(403, MSG.limiteUsuarios(limits.users));
  if (await findUserByLoginId({ email, phone })) fail(409, MSG.identificadorJaCadastrado);
  const user = await createUser({
    id: newId(), companyId: req.company.id, name, email, phone,
    passwordHash: hashPassword(password), role: 'member', createdAt: now(),
  });
  res.status(201).json({ user: publicUser(user) });
}));

app.delete('/api/users/:id', requireAuth, requireOwner, wrap(async (req, res) => {
  const target = await getUserById(req.params.id);
  if (!target || target.companyId !== req.company.id) fail(404, MSG.usuarioNaoEncontrado);
  if (target.role === 'owner') fail(400, MSG.naoApagarDono);
  await deleteUser(target.id);
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ produtos
function productFields(body, { partial = false } = {}) {
  const fields = {};
  if (!partial || body?.name !== undefined) {
    const name = str(body?.name, 160);
    if (!name) fail(400, MSG.produtoNomeObrigatorio);
    fields.name = name;
  }
  if (body?.sku !== undefined) fields.sku = str(body.sku, 80);
  if (body?.category !== undefined) fields.category = str(body.category, 80);
  if (body?.unit !== undefined) fields.unit = str(body.unit, 20) || 'un';
  const costPrice = numField(body?.costPrice, 'preço de custo');
  if (costPrice !== undefined) fields.costPrice = costPrice;
  const salePrice = numField(body?.salePrice, 'preço de venda');
  if (salePrice !== undefined) fields.salePrice = salePrice;
  const minStock = numField(body?.minStock, 'estoque mínimo', { round: round3 });
  if (minStock !== undefined) fields.minStock = minStock;
  const expiresAt = dateField(body?.expiresAt);
  if (expiresAt !== undefined) fields.expiresAt = expiresAt;
  return fields;
}

// Registra a movimentação com delta assinado (entrada +, saída −,
// ajuste = saldo novo − saldo antigo) e o saldo depois dela.
async function registerMovement(company, user, product, { type, quantity, delta, reason, note }) {
  return createMovement({
    id: newId(), companyId: company.id, productId: product.id,
    productName: product.name, type,
    quantity, delta: round3(delta), balanceAfter: product.quantity,
    reason, note, userId: user.id, userName: user.name, createdAt: now(),
  });
}

async function createProductWithInitialStock(company, user, fields, initialQuantity) {
  const ts = now();
  const product = await createProduct({
    id: newId(), companyId: company.id,
    sku: '', category: '', unit: 'un', costPrice: 0, salePrice: 0,
    minStock: 0, expiresAt: null,
    ...fields,
    quantity: initialQuantity,
    createdAt: ts, updatedAt: ts,
    lastMovementAt: initialQuantity > 0 ? ts : null,
  });
  if (initialQuantity > 0) {
    await createMovement({
      id: newId(), companyId: company.id, productId: product.id,
      productName: product.name, type: 'entrada', quantity: initialQuantity,
      delta: initialQuantity, balanceAfter: initialQuantity,
      reason: 'estoque inicial', note: '',
      userId: user.id, userName: user.name, createdAt: ts,
    });
  }
  return product;
}

app.get('/api/products', requireAuth, wrap(async (req, res) => {
  const search = normalizeText(str(req.query.search, 120));
  const category = normalizeText(str(req.query.category, 80));
  let products = await listProducts(req.company.id);
  if (search) {
    products = products.filter((p) =>
      normalizeText(`${p.name} ${p.sku} ${p.category}`).includes(search));
  }
  if (category) {
    products = products.filter((p) => normalizeText(p.category).includes(category));
  }
  res.json({ products });
}));

app.post('/api/products', requireAuth, wrap(async (req, res) => {
  const fields = productFields(req.body);
  const initialQuantity = numField(req.body?.quantity, 'quantidade', { round: round3 }) ?? 0;
  const limits = PLANS[req.company.plan] || PLANS.teste;
  if ((await countProducts(req.company.id)) >= limits.products) {
    fail(403, MSG.limiteProdutos(limits.products));
  }
  const product = await createProductWithInitialStock(
    req.company, req.user, fields, initialQuantity
  );
  res.status(201).json({ product });
}));

app.put('/api/products/:id', requireAuth, wrap(async (req, res) => {
  const current = await getProduct(req.company.id, req.params.id);
  if (!current) fail(404, MSG.produtoNaoEncontrado);
  // quantity NÃO muda por aqui: saldo só muda com movimentação (histórico).
  const fields = productFields(req.body, { partial: true });
  const product = await updateProduct(req.company.id, current.id, {
    ...fields, updatedAt: now(),
  });
  res.json({ product });
}));

app.delete('/api/products/:id', requireAuth, wrap(async (req, res) => {
  const current = await getProduct(req.company.id, req.params.id);
  if (!current) fail(404, MSG.produtoNaoEncontrado);
  await deleteProduct(req.company.id, current.id);
  res.json({ ok: true });
}));

app.post('/api/products/import', requireAuth, wrap(async (req, res) => {
  const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
  if (!csv.trim()) fail(400, MSG.csvVazio);
  const { items, errors: parseErrors, headerOk } = parseProductsCsv(csv);
  if (!headerOk) fail(400, MSG.csvSemCabecalho);

  const limits = PLANS[req.company.plan] || PLANS.teste;
  let count = await countProducts(req.company.id);
  const errors = parseErrors.map((e) => MSG.csvLinhaSemNome(e.line));
  let created = 0;
  let skipped = parseErrors.length;

  for (const item of items) {
    if (count >= limits.products) {
      skipped += items.length - created;
      errors.push(MSG.csvLimitePlano(limits.products));
      break;
    }
    const { line, quantity, ...fields } = item;
    await createProductWithInitialStock(req.company, req.user, fields, quantity);
    created += 1;
    count += 1;
  }
  res.json({ created, skipped, errors });
}));

app.get('/api/products/export.csv', requireAuth, wrap(async (req, res) => {
  const products = await listProducts(req.company.id);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="produtos-stocktalk.csv"');
  res.send(productsToCsv(products));
}));

// ------------------------------------------------------------------ movimentações
const DEFAULT_REASON = { entrada: 'compra', saida: 'venda', ajuste: 'ajuste' };

app.post('/api/movements', requireAuth, wrap(async (req, res) => {
  const product = await getProduct(req.company.id, str(req.body?.productId, 80));
  if (!product) fail(404, MSG.produtoNaoEncontrado);
  const type = str(req.body?.type, 20);
  if (!['entrada', 'saida', 'ajuste'].includes(type)) fail(400, MSG.tipoMovimentoInvalido);
  const quantity = numField(req.body?.quantity, 'quantidade', { round: round3 });
  if (quantity === undefined) fail(400, MSG.quantidadePositiva);
  if (type !== 'ajuste' && quantity <= 0) fail(400, MSG.quantidadePositiva);
  if (type === 'saida' && quantity > product.quantity) {
    fail(400, MSG.saidaMaiorQueEstoque(product.quantity));
  }
  const reason = str(req.body?.reason, 60) || DEFAULT_REASON[type];
  const note = str(req.body?.note, 300);

  const previousQuantity = product.quantity;
  const newQuantity = round3(
    type === 'entrada' ? previousQuantity + quantity
      : type === 'saida' ? previousQuantity - quantity
        : quantity
  );
  const ts = now();
  const updated = await updateProduct(req.company.id, product.id, {
    quantity: newQuantity, updatedAt: ts, lastMovementAt: ts,
  });
  const movement = await registerMovement(req.company, req.user, updated, {
    type, quantity, delta: newQuantity - previousQuantity, reason, note,
  });
  res.status(201).json({ product: updated, movement: publicMovement(movement) });
}));

app.get('/api/movements', requireAuth, wrap(async (req, res) => {
  const movements = await listMovements(req.company.id, {
    productId: str(req.query.productId, 80) || null,
    limit: req.query.limit,
  });
  res.json({ movements: movements.map(publicMovement) });
}));

// Exportação completa em Excel (.xlsx): resumo explicado com dashboard
// de gráficos nativos, produtos, movimentações, alertas e guia de leitura.
// Só dados da empresa logada.
app.get('/api/export.xlsx', requireAuth, wrap(async (req, res) => {
  const [products, movements] = await Promise.all([
    listProducts(req.company.id),
    listAllMovements(req.company.id),
  ]);
  const generatedAt = now();
  const buffer = buildStockWorkbook({
    company: req.company, products, movements, generatedAt,
  });
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${exportFileName(req.company.name, generatedAt)}"`
  );
  res.send(buffer);
}));

// ------------------------------------------------------------------ painel
app.get('/api/dashboard', requireAuth, wrap(async (req, res) => {
  const [products, movements] = await Promise.all([
    listProducts(req.company.id),
    listAllMovements(req.company.id),
  ]);
  res.json(buildDashboard(products, movements));
}));

// ------------------------------------------------------------------ admin
// Troca manual de plano (ex.: depois de confirmar um Pix). Protegida por
// ADMIN_TOKEN no cabeçalho x-admin-token; sem a variável, rota desligada.
app.put('/api/admin/companies/:id/plan', wrap(async (req, res) => {
  const adminToken = (process.env.ADMIN_TOKEN || '').trim();
  if (!adminToken) fail(403, MSG.adminDesligado);
  const given = String(req.headers['x-admin-token'] || '');
  const a = Buffer.from(given);
  const b = Buffer.from(adminToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    fail(403, MSG.adminTokenInvalido);
  }
  const plan = str(req.body?.plan, 30);
  if (!PLANS[plan]) fail(400, MSG.planoInvalido);
  const company = await getCompanyById(req.params.id);
  if (!company) fail(404, MSG.empresaNaoEncontrada);
  const updated = await updateCompany(company.id, { plan });
  res.json({ company: await publicCompany(updated) });
}));

// ------------------------------------------------------------------ páginas
const sendPage = (file) => (req, res) => {
  const filePath = path.join(publicDir, file);
  if (fs.existsSync(filePath)) return res.sendFile(filePath);
  return res.status(503).type('text/plain; charset=utf-8')
    .send('StockTalk: página em construção.');
};
app.get('/', sendPage('landing.html'));
app.get('/app', sendPage('app.html'));
app.use(express.static(publicDir));

// ------------------------------------------------------------------ erros
app.use('/api', (req, res) => res.status(404).json({ error: MSG.rotaNaoEncontrada }));
app.use((req, res) => res.status(404).type('text/plain; charset=utf-8').send(MSG.rotaNaoEncontrada));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: MSG.corpoGrande });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: MSG.corpoInvalido });
  }
  console.error('[stocktalk] erro interno:', err);
  return res.status(500).json({ error: MSG.erroInterno });
});

initStore()
  .then(() => {
    app.listen(PORT, () => {
      console.log(
        `[stocktalk] ouvindo na porta ${PORT} | armazenamento: ${storageMode} | ` +
        `login Google: ${isGoogleAuthConfigured() ? 'configurado' : 'desligado (sem GOOGLE_CLIENT_ID/SECRET)'}`
      );
    });
  })
  .catch((err) => {
    console.error('[stocktalk] falha ao iniciar o armazenamento:', err);
    process.exit(1);
  });
