// CSV do StockTalk: parser próprio simples (sem biblioteca pesada),
// com suporte a aspas, separador ; ou , detectado, cabeçalho flexível
// em português ou inglês e números com vírgula decimal (jeito brasileiro
// de planilha: 1.234,56).

const stripAccents = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const normalizeHeader = (s) =>
  stripAccents(s).toLowerCase().trim().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');

// Apelidos de coluna aceitos na importação (já normalizados).
const HEADER_ALIASES = {
  name: ['nome', 'name', 'produto', 'item', 'descricao_do_produto'],
  sku: ['sku', 'codigo', 'code', 'cod', 'referencia', 'ref', 'codigo_de_barras'],
  category: ['categoria', 'category', 'grupo'],
  unit: ['unidade', 'unit', 'un', 'medida'],
  costPrice: ['custo', 'preco_custo', 'preco_de_custo', 'custo_unitario', 'cost', 'cost_price'],
  salePrice: ['preco', 'preco_venda', 'preco_de_venda', 'venda', 'valor', 'price', 'sale_price'],
  quantity: ['quantidade', 'estoque', 'qtd', 'quantity', 'saldo', 'estoque_atual', 'quantidade_atual'],
  minStock: ['minimo', 'estoque_minimo', 'min', 'min_stock', 'quantidade_minima'],
  expiresAt: ['validade', 'vencimento', 'data_validade', 'data_de_validade', 'expires', 'expires_at'],
};

const aliasToField = {};
for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) aliasToField[alias] = field;
}

// Detecta o separador olhando a primeira linha (fora de aspas).
function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  let semis = 0;
  let commas = 0;
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === ';') semis += 1;
    else if (!inQuotes && ch === ',') commas += 1;
  }
  return semis >= commas ? ';' : ',';
}

// Parser CSV com aspas ("" escapa aspas), quebras de linha dentro de
// aspas e \r\n. Retorna array de linhas (arrays de strings).
export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

// "1.234,56" -> 1234.56 | "12,5" -> 12.5 | "R$ 9,90" -> 9.9 | "12.5" -> 12.5
export function parseNumber(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value).trim().replace(/R\$\s*/gi, '').replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Aceita AAAA-MM-DD, DD/MM/AAAA e DD-MM-AAAA. Retorna 'AAAA-MM-DD' ou null.
export function parseDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return validDate(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return validDate(m[3], m[2].padStart(2, '0'), m[1].padStart(2, '0'));
  return null;
}

function validDate(y, mo, d) {
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) ||
      date.getUTCMonth() !== Number(mo) - 1 ||
      date.getUTCDate() !== Number(d)) return null;
  return `${y}-${mo}-${d}`;
}

// Lê o CSV de importação e devolve { items, errors } onde cada item já
// vem nos campos do produto. Quem chama decide limite de plano e criação.
export function parseProductsCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { items: [], errors: [], headerOk: false };
  const header = rows[0].map(normalizeHeader);
  const columnField = header.map((h) => aliasToField[h] || null);
  if (!columnField.includes('name')) return { items: [], errors: [], headerOk: false };

  const items = [];
  const errors = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i];
    const raw = {};
    columnField.forEach((field, idx) => {
      if (field && raw[field] === undefined) raw[field] = String(cells[idx] ?? '').trim();
    });
    const line = i + 1;
    if (!raw.name) {
      errors.push({ line, reason: 'sem_nome' });
      continue;
    }
    const numOr = (v, fallback) => {
      const n = parseNumber(v);
      return n == null || n < 0 ? fallback : n;
    };
    items.push({
      line,
      name: raw.name.slice(0, 160),
      sku: (raw.sku || '').slice(0, 80),
      category: (raw.category || '').slice(0, 80),
      unit: (raw.unit || 'un').slice(0, 20) || 'un',
      costPrice: numOr(raw.costPrice, 0),
      salePrice: numOr(raw.salePrice, 0),
      quantity: numOr(raw.quantity, 0),
      minStock: numOr(raw.minStock, 0),
      expiresAt: raw.expiresAt ? parseDate(raw.expiresAt) : null,
    });
  }
  return { items, errors, headerOk: true };
}

// ---- exportação (jeito Excel brasileiro: ; e vírgula decimal) ----
const csvCell = (value) => {
  const s = String(value ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvMoney = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
const csvQty = (v) => String(Number(v) || 0).replace('.', ',');

export function productsToCsv(products) {
  const header = 'nome;sku;categoria;unidade;custo;preco_venda;quantidade;estoque_minimo;validade';
  const lines = products.map((p) => [
    csvCell(p.name), csvCell(p.sku), csvCell(p.category), csvCell(p.unit),
    csvMoney(p.costPrice), csvMoney(p.salePrice), csvQty(p.quantity),
    csvQty(p.minStock), csvCell(p.expiresAt || ''),
  ].join(';'));
  // BOM para o Excel abrir os acentos certos.
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}
