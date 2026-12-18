// Autenticação do StockTalk, no mesmo padrão já testado no GeneratorJob:
//
// - Senha só como hash scrypt com salt; comparação com timingSafeEqual.
// - Sessão em cookie HttpOnly assinado (HMAC-SHA256) com SESSION_SECRET.
//   Sem a variável, usa segredo de desenvolvimento e avisa no log.
// - Login com Google (OAuth 2.0 / OpenID Connect) só com
//   GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET no ambiente: state e nonce
//   em cookie assinado, ID token validado contra o JWKS do Google
//   (RS256, emissor, audiência, expiração, nonce, e-mail verificado).
// - Rate limit simples em memória para login/cadastro.

import crypto from 'crypto';

export const SESSION_COOKIE = 'st_session';
export const OAUTH_COOKIE = 'st_oauth';
const SESSION_DAYS = 30;

// Sem SESSION_SECRET no ambiente, gera um segredo aleatório por boot:
// sessões caem a cada reinício, mas nada conhecido/publicado assina cookie.
let bootSecret = null;
const sessionSecret = () => {
  const secret = (process.env.SESSION_SECRET || '').trim();
  if (!secret) {
    if (!bootSecret) {
      bootSecret = crypto.randomBytes(32).toString('hex');
      console.warn(
        '[stocktalk] AVISO: SESSION_SECRET não definida — usando segredo ' +
        'aleatório deste boot. Defina SESSION_SECRET em produção.'
      );
    }
    return bootSecret;
  }
  return secret;
};

// ---- senha (scrypt) ----
export const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
};

export const verifyPassword = (password, stored) => {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
};

// Hash descartável para gastar o mesmo tempo quando o e-mail não existe
// (não revela pelo tempo de resposta se a conta existe).
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
export const verifyPasswordOrDummy = (password, stored) =>
  verifyPassword(password, stored || DUMMY_HASH) && Boolean(stored);

// ---- token assinado genérico (payload base64url + HMAC) ----
const signPayload = (data) => {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
};

const parseSignedPayload = (token) => {
  if (!token) return null;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  if (sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
};

// ---- sessão: carrega empresa + usuário + papel ----
export const createSessionToken = ({ companyId, userId, role }) =>
  signPayload({
    cid: companyId, uid: userId, role,
    exp: Date.now() + SESSION_DAYS * 24 * 3600 * 1000,
  });

export const parseSessionToken = (token) => {
  const data = parseSignedPayload(token);
  if (!data || !data.cid || !data.uid) return null;
  return { companyId: data.cid, userId: data.uid, role: data.role || 'member' };
};

// ---- cookies ----
export const parseCookies = (req) => {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (name) cookies[name] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return cookies;
};

const isSecureRequest = (req) =>
  process.env.NODE_ENV === 'production' ||
  req.headers['x-forwarded-proto'] === 'https' ||
  req.secure === true;

export const setCookie = (req, res, name, value, maxAgeSeconds) => {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
};

export const clearCookie = (req, res, name) => setCookie(req, res, name, '', 0);

export const startSession = (req, res, session) =>
  setCookie(req, res, SESSION_COOKIE, createSessionToken(session), SESSION_DAYS * 24 * 3600);

// ---- rate limit simples em memória (login/cadastro) ----
const attempts = new Map(); // chave -> [timestamps]
export const rateLimit = ({ max = 20, windowMs = 15 * 60 * 1000 } = {}) => (req, res, next) => {
  const key = `${req.ip || req.socket?.remoteAddress || 'sem-ip'}:${req.path}`;
  const nowTs = Date.now();
  const recent = (attempts.get(key) || []).filter((t) => nowTs - t < windowMs);
  if (recent.length >= max) {
    return res.status(429).json({
      error: 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.',
    });
  }
  recent.push(nowTs);
  attempts.set(key, recent);
  if (attempts.size > 10000) attempts.clear(); // não crescer sem limite
  return next();
};

// ---- Google OAuth ----
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

const googleClientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
const googleClientSecret = () => (process.env.GOOGLE_CLIENT_SECRET || '').trim();
export const isGoogleAuthConfigured = () => Boolean(googleClientId() && googleClientSecret());

// URL de retorno registrada no Google Cloud Console
// (ex.: https://stocktalk.onrender.com/auth/google/callback).
// GOOGLE_REDIRECT_URI fixa; sem ela, deriva do host da requisição —
// o Google só aceita URLs pré-registradas, então host forjado não desvia.
export const googleRedirectUri = (req) => {
  const fixed = (process.env.GOOGLE_REDIRECT_URI || '').trim();
  if (fixed) return fixed;
  const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}/auth/google/callback`;
};

export const createOAuthState = () => {
  const data = {
    state: crypto.randomBytes(32).toString('base64url'),
    nonce: crypto.randomBytes(32).toString('base64url'),
  };
  return { data, cookieValue: signPayload({ ...data, exp: Date.now() + 10 * 60 * 1000 }) };
};

export const parseOAuthStateCookie = (value) => {
  const data = parseSignedPayload(value);
  if (!data || !data.state || !data.nonce) return null;
  return { state: data.state, nonce: data.nonce };
};

export const buildGoogleAuthUrl = (redirectUri, data) => {
  const params = new URLSearchParams({
    client_id: googleClientId(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: data.state,
    nonce: data.nonce,
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
};

let jwksCache = null;
async function getGoogleJwks() {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < 60 * 60 * 1000) return jwksCache.keys;
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error('jwks');
  const data = await res.json();
  jwksCache = { keys: data.keys || [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

const decodeJwtPart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());

async function verifyIdToken(idToken, expectedNonce) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('token');
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJwtPart(headerPart);
  const payload = decodeJwtPart(payloadPart);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('token');
  const keys = await getGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('token');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const valid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerPart}.${payloadPart}`),
    publicKey,
    Buffer.from(signaturePart, 'base64url')
  );
  if (!valid) throw new Error('token');
  if (!GOOGLE_ISSUERS.has(payload.iss)) throw new Error('token');
  if (payload.aud !== googleClientId()) throw new Error('token');
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error('token');
  if (payload.nonce !== expectedNonce) throw new Error('token');
  const email = String(payload.email || '').trim().toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (!email || !emailVerified) throw new Error('email_nao_verificado');
  return { email, name: String(payload.name || '').trim() };
}

export async function exchangeCodeForProfile(code, redirectUri, expectedNonce) {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: googleClientId(),
      client_secret: googleClientSecret(),
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) throw new Error('troca_codigo');
  return verifyIdToken(String(data.id_token), expectedNonce);
}
