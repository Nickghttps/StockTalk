// Exportação Excel do StockTalk: arquivo .xlsx de verdade (OOXML),
// gerado sem biblioteca pesada — só Node + zlib para o zip.
//
// A planilha é pensada como um relatório de consultor financeiro:
// aba Resumo com indicadores explicados em frase simples e um
// dashboard com 4 gráficos NATIVOS do Excel (editáveis, ligados às
// células de dados no fim da aba), Produtos, Movimentações,
// Alertas e recomendações e Como ler esta planilha.
//
// Só entram os dados da empresa que pediu a exportação (quem chama
// passa produtos/movimentações já filtrados por companyId).

import zlib from 'zlib';
import { buildDashboard } from './insights.js';
import { fmtMoney, fmtNum } from './messages.js';

const DAY = 24 * 3600 * 1000;
const TZ = 'America/Sao_Paulo';
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const plural = (n, s, p) => (n === 1 ? s : p);

// ------------------------------------------------------------------ cores
const C = {
  navy: '0B1220', navy2: '16223D', orange: 'F97316', amber: 'FBBF24',
  ink: '16223D', muted: '5B6B85', white: 'FFFFFF', paper: 'F8FAFC',
  alt: 'EEF3FA', line: 'C9D4E6', softOrange: 'FFF1E6',
  green: '15803D', greenBg: 'DCFCE7', red: 'B91C1C', redBg: 'FEE2E2',
  yellow: '92400E', yellowBg: 'FEF3C7', blue: '1D4ED8', blueBg: 'DBEAFE',
  grayBg: 'E2E8F0',
};
const CHART_COLORS = ['F97316', '16223D', 'FBBF24', '2563EB', '16A34A', 'DC2626', '7C3AED', '0891B2', 'DB2777'];

// ------------------------------------------------------------------ datas
const dtf = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function zonedParts(ts) {
  const parts = {};
  for (const p of dtf.formatToParts(new Date(ts))) parts[p.type] = Number(p.value);
  return parts; // {year, month, day, hour, minute, second} no fuso da empresa
}
// Serial do Excel a partir do horário de parede em São Paulo.
function excelSerial(ts) {
  const p = zonedParts(ts);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return (wall - Date.UTC(1899, 11, 30)) / DAY;
}
function dateSerial(isoDate) {
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / DAY;
}
export function exportDateStamp(ts = Date.now()) {
  const p = zonedParts(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
const MONTHS_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// ------------------------------------------------------------------ XML/zip
const escXml = (v) => String(v ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
// Zip mínimo (deflate) suficiente para OOXML.
function zipFiles(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nomes em UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // hora
    local.writeUInt16LE(0x21, 12); // data 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, compressed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

// ------------------------------------------------------------------ estilos
const NUM_FMTS = {
  money: '"R$" #,##0.00',
  qty: '#,##0.###',
  int: '#,##0',
  pct: '0.0%',
  date: 'dd/mm/yyyy',
  datetime: 'dd/mm/yyyy hh:mm',
};
class StyleBook {
  constructor() {
    this.fonts = []; this.fontIds = new Map();
    this.fills = []; this.fillIds = new Map();
    this.borders = []; this.borderIds = new Map();
    this.xfs = []; this.xfIds = new Map();
    // fills 0 e 1 são obrigatórios no OOXML (none e gray125)
    this.fill({ pattern: 'none' });
    this.fill({ pattern: 'gray125' });
  }
  font({ size = 11, bold = false, color = C.ink, italic = false } = {}) {
    const key = `${size}|${bold}|${color}|${italic}`;
    if (!this.fontIds.has(key)) {
      this.fontIds.set(key, this.fonts.length);
      this.fonts.push(
        `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}` +
        `<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`
      );
    }
    return this.fontIds.get(key);
  }
  fill({ pattern = 'solid', color = C.white } = {}) {
    const key = `${pattern}|${color}`;
    if (!this.fillIds.has(key)) {
      this.fillIds.set(key, this.fills.length);
      this.fills.push(pattern === 'solid'
        ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor rgb="FF${color}"/></patternFill></fill>`
        : `<fill><patternFill patternType="${pattern}"/></fill>`);
    }
    return this.fillIds.get(key);
  }
  border(kind = 'none') {
    if (!this.borderIds.has(kind)) {
      this.borderIds.set(kind, this.borders.length);
      if (kind === 'thin') {
        const side = `<left style="thin"><color rgb="FF${C.line}"/></left>` +
          `<right style="thin"><color rgb="FF${C.line}"/></right>` +
          `<top style="thin"><color rgb="FF${C.line}"/></top>` +
          `<bottom style="thin"><color rgb="FF${C.line}"/></bottom>`;
        this.borders.push(`<border>${side}<diagonal/></border>`);
      } else if (kind === 'bottom') {
        this.borders.push(
          `<border><left/><right/><top/><bottom style="medium"><color rgb="FF${C.orange}"/></bottom><diagonal/></border>`
        );
      } else {
        this.borders.push('<border><left/><right/><top/><bottom/><diagonal/></border>');
      }
    }
    return this.borderIds.get(kind);
  }
  xf({ font = {}, fill = C.white, border = 'none', numFmt = null, align = {} } = {}) {
    const fontId = this.font(font);
    const fillId = fill ? this.fill({ color: fill }) : 0;
    const borderId = this.border(border);
    const fmtId = numFmt ? 164 + Object.keys(NUM_FMTS).indexOf(numFmt) : 0;
    const key = [fontId, fillId, borderId, fmtId, JSON.stringify(align)].join('|');
    if (!this.xfIds.has(key)) {
      this.xfIds.set(key, this.xfs.length);
      const alignAttrs = [
        align.horizontal ? `horizontal="${align.horizontal}"` : '',
        align.vertical ? `vertical="${align.vertical}"` : 'vertical="center"',
        align.wrap ? 'wrapText="1"' : '',
        align.indent ? `indent="${align.indent}"` : '',
      ].filter(Boolean).join(' ');
      this.xfs.push(
        `<xf numFmtId="${fmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
        `${numFmt ? ' applyNumberFormat="1"' : ''} applyFont="1"${fill ? ' applyFill="1"' : ''}` +
        `${border !== 'none' ? ' applyBorder="1"' : ''} applyAlignment="1">` +
        `<alignment ${alignAttrs}/></xf>`
      );
    }
    return this.xfIds.get(key);
  }
  xml() {
    const numFmts = Object.entries(NUM_FMTS)
      .map(([name, code], i) => `<numFmt numFmtId="${164 + i}" formatCode="${escXml(code)}"/>`)
      .join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<numFmts count="${Object.keys(NUM_FMTS).length}">${numFmts}</numFmts>` +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';
  }
}

// Estilos nomeados usados nas abas (criados sob demanda no StyleBook).
function makeStyles(sb) {
  const wrap = { wrap: true };
  return {
    title: sb.xf({ font: { size: 18, bold: true, color: C.white }, fill: C.navy2 }),
    subtitle: sb.xf({ font: { size: 11, color: C.amber }, fill: C.navy2 }),
    meta: sb.xf({ font: { size: 11, color: C.muted } }),
    metaDate: sb.xf({ font: { size: 11, bold: true }, numFmt: 'datetime' }),
    section: sb.xf({ font: { size: 13, bold: true, color: C.navy2 }, border: 'bottom' }),
    header: sb.xf({
      font: { size: 11, bold: true, color: C.white }, fill: C.navy2, border: 'thin',
      align: { horizontal: 'center', wrap: true },
    }),
    headerOrange: sb.xf({
      font: { size: 11, bold: true, color: C.white }, fill: C.orange, border: 'thin',
      align: { horizontal: 'center', wrap: true },
    }),
    text: sb.xf({ align: { ...wrap, indent: 1 } }),
    textAlt: sb.xf({ fill: C.alt, align: { ...wrap, indent: 1 } }),
    textBold: sb.xf({ font: { bold: true }, align: { ...wrap, indent: 1 } }),
    textBoldAlt: sb.xf({ font: { bold: true }, fill: C.alt, align: { ...wrap, indent: 1 } }),
    small: sb.xf({ font: { size: 10, color: C.muted }, align: wrap }),
    phrase: sb.xf({ fill: C.softOrange, align: { ...wrap, indent: 1 } }),
    money: sb.xf({ numFmt: 'money', align: { horizontal: 'right', indent: 1 } }),
    moneyAlt: sb.xf({ numFmt: 'money', fill: C.alt, align: { horizontal: 'right', indent: 1 } }),
    moneyBold: sb.xf({ font: { bold: true }, numFmt: 'money', fill: C.softOrange, border: 'thin', align: { horizontal: 'right', indent: 1 } }),
    qty: sb.xf({ numFmt: 'qty', align: { horizontal: 'right', indent: 1 } }),
    qtyAlt: sb.xf({ numFmt: 'qty', fill: C.alt, align: { horizontal: 'right', indent: 1 } }),
    int: sb.xf({ numFmt: 'int', align: { horizontal: 'right', indent: 1 } }),
    intAlt: sb.xf({ numFmt: 'int', fill: C.alt, align: { horizontal: 'right', indent: 1 } }),
    pct: sb.xf({ numFmt: 'pct', align: { horizontal: 'right', indent: 1 } }),
    pctAlt: sb.xf({ numFmt: 'pct', fill: C.alt, align: { horizontal: 'right', indent: 1 } }),
    date: sb.xf({ numFmt: 'date', align: { horizontal: 'center' } }),
    dateAlt: sb.xf({ numFmt: 'date', fill: C.alt, align: { horizontal: 'center' } }),
    datetime: sb.xf({ numFmt: 'datetime', align: { horizontal: 'center' } }),
    datetimeAlt: sb.xf({ numFmt: 'datetime', fill: C.alt, align: { horizontal: 'center' } }),
    center: sb.xf({ align: { horizontal: 'center', wrap: true } }),
    centerAlt: sb.xf({ fill: C.alt, align: { horizontal: 'center', wrap: true } }),
    totalLabel: sb.xf({ font: { bold: true, color: C.white }, fill: C.navy2, border: 'thin', align: wrap }),
    totalMoney: sb.xf({ font: { bold: true, color: C.white }, fill: C.navy2, border: 'thin', numFmt: 'money', align: { horizontal: 'right' } }),
    totalQty: sb.xf({ font: { bold: true, color: C.white }, fill: C.navy2, border: 'thin', numFmt: 'qty', align: { horizontal: 'right' } }),
    badgeOk: sb.xf({ font: { bold: true, color: C.green }, fill: C.greenBg, align: { horizontal: 'center' } }),
    badgeWarn: sb.xf({ font: { bold: true, color: C.yellow }, fill: C.yellowBg, align: { horizontal: 'center' } }),
    badgeBad: sb.xf({ font: { bold: true, color: C.red }, fill: C.redBg, align: { horizontal: 'center' } }),
    badgeInfo: sb.xf({ font: { bold: true, color: C.blue }, fill: C.blueBg, align: { horizontal: 'center' } }),
    badgeGray: sb.xf({ font: { bold: true, color: C.muted }, fill: C.grayBg, align: { horizontal: 'center' } }),
  };
}

// ------------------------------------------------------------------ aba
const colName = (idx) => { // 0 -> A
  let n = idx + 1; let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
class Sheet {
  constructor(name, { tabColor = C.orange, widths = [], showGrid = true } = {}) {
    this.name = name; this.tabColor = tabColor; this.widths = widths;
    this.showGrid = showGrid;
    this.rows = new Map(); this.merges = [];
    this.freeze = null; this.filterRef = null; this.drawing = false; this.printTitles = null;
  }
  set(row, col, value, style = 0) { // row/col começam em 1/0
    if (!this.rows.has(row)) this.rows.set(row, { height: null, cells: new Map() });
    this.rows.get(row).cells.set(col, { value, style });
    return this;
  }
  formula(row, col, formula, cached, style = 0) {
    if (!this.rows.has(row)) this.rows.set(row, { height: null, cells: new Map() });
    this.rows.get(row).cells.set(col, { formula, value: cached, style });
    return this;
  }
  height(row, h) {
    if (!this.rows.has(row)) this.rows.set(row, { height: null, cells: new Map() });
    this.rows.get(row).height = h;
    return this;
  }
  merge(r1, c1, r2, c2) {
    this.merges.push(`${colName(c1)}${r1}:${colName(c2)}${r2}`);
    return this;
  }
  // Título padrão das abas: faixa azul-marinho + empresa + data.
  titleBlock(S, { title, subtitle, companyName, generatedAt, lastCol }) {
    this.merge(1, 0, 1, lastCol).merge(2, 0, 2, lastCol);
    this.set(1, 0, title, S.title).height(1, 30);
    this.set(2, 0, subtitle, S.subtitle).height(2, 20);
    for (let c = 1; c <= lastCol; c += 1) { this.set(1, c, null, S.title); this.set(2, c, null, S.subtitle); }
    this.set(3, 0, `Empresa: ${companyName}`, S.textBold);
    this.merge(3, 0, 3, lastCol >= 6 ? 3 : 0);
    this.set(3, Math.max(1, lastCol - 2), 'Gerado em:', S.meta);
    this.set(3, Math.max(2, lastCol - 1), excelSerial(generatedAt), S.metaDate);
    if (lastCol >= 3) this.merge(3, lastCol - 1, 3, lastCol);
    return this;
  }
  xml() {
    const cols = this.widths.map((w, i) =>
      `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const rowsXml = [...this.rows.entries()].sort((a, b) => a[0] - b[0]).map(([r, row]) => {
      const cells = [...row.cells.entries()].sort((a, b) => a[0] - b[0]).map(([c, cell]) => {
        const ref = `${colName(c)}${r}`;
        const s = cell.style != null ? ` s="${cell.style}"` : '';
        if (cell.formula) {
          return `<c r="${ref}"${s}><f>${escXml(cell.formula)}</f><v>${Number(cell.value) || 0}</v></c>`;
        }
        if (cell.value == null || cell.value === '') return `<c r="${ref}"${s}/>`;
        if (typeof cell.value === 'number') return `<c r="${ref}"${s}><v>${cell.value}</v></c>`;
        return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escXml(cell.value)}</t></is></c>`;
      }).join('');
      const h = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      return `<row r="${r}"${h}>${cells}</row>`;
    }).join('');
    const freeze = this.freeze
      ? `<pane ${this.freeze.x ? `xSplit="${this.freeze.x}" ` : ''}ySplit="${this.freeze.y}" ` +
        `topLeftCell="${colName(this.freeze.x || 0)}${this.freeze.y + 1}" activePane="bottomLeft" state="frozen"/>` +
        '<selection pane="bottomLeft" activeCell="A1" sqref="A1"/>'
      : '<selection activeCell="A1" sqref="A1"/>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheetPr><tabColor rgb="FF${this.tabColor}"/>` +
      '<pageSetUpPr fitToPage="1"/></sheetPr>' +
      `<sheetViews><sheetView workbookViewId="0" showGridLines="${this.showGrid ? 1 : 0}">${freeze}</sheetView></sheetViews>` +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      (cols ? `<cols>${cols}</cols>` : '') +
      `<sheetData>${rowsXml}</sheetData>` +
      (this.filterRef ? `<autoFilter ref="${this.filterRef}"/>` : '') +
      (this.merges.length
        ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
        : '') +
      '<pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>' +
      '<pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      (this.drawing ? '<drawing r:id="rId1"/>' : '') +
      '</worksheet>';
  }
}

// ------------------------------------------------------------------ gráficos nativos
// Chart XML do OOXML: gráfico de verdade do Excel, editável e ligado
// às células (com valores em cache para abrir bonito em qualquer leitor).
const solidFill = (color) =>
  `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
const chartText = (text, { size = 1200, bold = false, color = C.ink } = {}) =>
  '<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>' +
  `<a:defRPr sz="${size}"${bold ? ' b="1"' : ''}>${solidFill(color)}</a:defRPr></a:pPr>` +
  `<a:r><a:rPr lang="pt-BR"/><a:t>${escXml(text)}</a:t></a:r></a:p></c:rich></c:tx>`;
const strCache = (values) =>
  `<c:strCache><c:ptCount val="${values.length}"/>` +
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${escXml(v)}</c:v></c:pt>`).join('') +
  '</c:strCache>';
const numCache = (values, format = 'General') =>
  `<c:numCache><c:formatCode>${escXml(format)}</c:formatCode><c:ptCount val="${values.length}"/>` +
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v) || 0}</c:v></c:pt>`).join('') +
  '</c:numCache>';

function seriesXml(series, idx) {
  const points = (series.pointColors || []).map((color, i) =>
    `<c:dPt><c:idx val="${i}"/><c:invertIfNegative val="0"/>` +
    `<c:spPr>${solidFill(color)}<a:ln>${solidFill(C.white)}</a:ln></c:spPr></c:dPt>`).join('');
  const labels = series.dataLabels
    ? '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/>' +
      `<c:showCatName val="${series.dataLabels.cat ? 1 : 0}"/>` +
      `<c:showPercent val="${series.dataLabels.percent ? 1 : 0}"/>` +
      '<c:showSerName val="0"/><c:showLeaderLines val="1"/></c:dLbls>'
    : '';
  return '<c:ser>' +
    `<c:idx val="${idx}"/><c:order val="${idx}"/>` +
    `<c:tx><c:v>${escXml(series.name)}</c:v></c:tx>` +
    (series.color
      ? `<c:spPr>${solidFill(series.color)}<a:ln>${solidFill(series.color)}</a:ln></c:spPr>`
      : '') +
    points + labels +
    `<c:cat><c:strRef><c:f>${escXml(series.catRef)}</c:f>${strCache(series.cats)}</c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>${escXml(series.valRef)}</c:f>${numCache(series.vals, series.numFmt || 'General')}</c:numRef></c:val>` +
    '</c:ser>';
}

function chartXml({ title, type, series, catAxisTitle = '', valAxisTitle = '', valNumFmt = null, legend = false }) {
  const isDoughnut = type === 'doughnut';
  const seriesPart = series.map(seriesXml).join('');
  let plot;
  if (isDoughnut) {
    plot = `<c:doughnutChart><c:varyColors val="1"/>${seriesPart}` +
      '<c:firstSliceAng val="270"/><c:holeSize val="55"/></c:doughnutChart>';
  } else {
    const dir = type === 'bar' ? 'bar' : 'col';
    plot = `<c:barChart><c:barDir val="${dir}"/><c:grouping val="clustered"/>` +
      '<c:varyColors val="0"/>' + seriesPart +
      '<c:gapWidth val="70"/><c:overlap val="0"/>' +
      '<c:axId val="100"/><c:axId val="200"/></c:barChart>';
  }
  const axes = isDoughnut ? '' :
    `<c:catAx><c:axId val="100"/><c:scaling><c:orientation val="${type === 'bar' ? 'maxMin' : 'minMax'}"/></c:scaling>` +
    '<c:delete val="0"/><c:axPos val="b"/>' +
    (catAxisTitle ? `<c:title>${chartText(catAxisTitle, { size: 1000, color: C.muted })}<c:overlay val="0"/></c:title>` : '') +
    '<c:tickLblPos val="nextTo"/><c:crossAx val="200"/><c:crosses val="autoZero"/><c:auto val="1"/></c:catAx>' +
    '<c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>' +
    '<c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>' +
    (valAxisTitle ? `<c:title>${chartText(valAxisTitle, { size: 1000, color: C.muted })}<c:overlay val="0"/></c:title>` : '') +
    (valNumFmt ? `<c:numFmt formatCode="${escXml(valNumFmt)}" sourceLinked="0"/>` : '') +
    `<c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="${type === 'bar' ? 'max' : 'autoZero'}"/></c:valAx>`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<c:date1904 val="0"/><c:lang val="pt-BR"/><c:roundedCorners val="0"/>' +
    '<c:chart>' +
    `<c:title>${chartText(title, { size: 1300, bold: true, color: C.navy2 })}<c:overlay val="0"/></c:title>` +
    '<c:autoTitleDeleted val="0"/>' +
    `<c:plotArea><c:layout/>${plot}${axes}</c:plotArea>` +
    (legend
      ? '<c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend>'
      : '') +
    '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>' +
    `<c:spPr>${solidFill(C.white)}<a:ln><a:solidFill><a:srgbClr val="${C.line}"/></a:solidFill></a:ln></c:spPr>` +
    '</c:chartSpace>';
}

function drawingXml(anchors) {
  const parts = anchors.map(({ chartId, from, to }, i) =>
    '<xdr:twoCellAnchor editAs="oneCell">' +
    `<xdr:from><xdr:col>${from.col}</xdr:col><xdr:colOff>0</xdr:colOff>` +
    `<xdr:row>${from.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:to><xdr:col>${to.col}</xdr:col><xdr:colOff>0</xdr:colOff>` +
    `<xdr:row>${to.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>' +
    `<xdr:cNvPr id="${i + 2}" name="Gráfico ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
    '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${chartId}"/>` +
    '</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>'
  ).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' + parts + '</xdr:wsDr>';
}

// ------------------------------------------------------------------ métricas
const isSale = (m) =>
  m.type === 'saida' && String(m.reason || '').trim().toLowerCase() === 'venda';

function expiryDays(expiresAt, nowTs) {
  if (!expiresAt) return null;
  const [y, mo, d] = String(expiresAt).slice(0, 10).split('-').map(Number);
  if (!y || !mo || !d) return null;
  const p = zonedParts(nowTs);
  return Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(p.year, p.month - 1, p.day)) / DAY);
}

function productInsights(products, movements, nowTs) {
  const since30 = nowTs - 30 * DAY;
  const sold30 = new Map();
  const lastSaleAt = new Map();
  for (const m of movements) {
    if (!isSale(m)) continue;
    if (m.createdAt >= since30) {
      sold30.set(m.productId, (sold30.get(m.productId) || 0) + Math.abs(Number(m.delta) || 0));
    }
    if (!lastSaleAt.has(m.productId) || m.createdAt > lastSaleAt.get(m.productId)) {
      lastSaleAt.set(m.productId, m.createdAt);
    }
  }
  return products.map((p) => {
    const qty = Number(p.quantity) || 0;
    const cost = Number(p.costPrice) || 0;
    const sale = Number(p.salePrice) || 0;
    const unitsSold30d = round3(sold30.get(p.id) || 0);
    const dailyRate = unitsSold30d / 30;
    const daysLeft = qty > 0 && dailyRate > 0 ? Math.ceil(qty / dailyRate) : null;
    const expDays = expiryDays(p.expiresAt, nowTs);
    const lastSale = lastSaleAt.get(p.id) || null;
    const daysStale = qty > 0
      ? Math.floor((nowTs - (lastSale || p.createdAt || nowTs)) / DAY)
      : null;
    const stale = qty > 0 && daysStale >= 45;
    const runningOut = daysLeft != null && daysLeft <= 14;
    const belowMin = Number(p.minStock) > 0 && qty <= Number(p.minStock);
    let situation = 'OK';
    if (qty === 0) situation = 'Sem estoque';
    else if (expDays != null && expDays < 0) situation = 'Vencido';
    else if (expDays != null && expDays <= 30) situation = 'Vencendo';
    else if (runningOut || belowMin) situation = 'Acabando';
    else if (stale) situation = 'Parado';
    return {
      ...p, qty, cost, sale,
      valueCost: round2(qty * cost), valueSale: round2(qty * sale),
      margin: sale > 0 ? (sale - cost) / sale : null,
      unitsSold30d, daysLeft, expDays, lastSale, daysStale, stale,
      runningOut, belowMin, situation,
    };
  });
}

function categoryValues(insights) {
  const byCategory = new Map();
  for (const p of insights) {
    const name = String(p.category || '').trim() || 'Sem categoria';
    byCategory.set(name, (byCategory.get(name) || 0) + p.valueCost);
  }
  const sorted = [...byCategory.entries()]
    .map(([name, value]) => ({ name, value: round2(value) }))
    .sort((a, b) => b.value - a.value);
  if (sorted.length <= 8) return sorted;
  const rest = sorted.slice(7).reduce((sum, c) => sum + c.value, 0);
  return [...sorted.slice(0, 7), { name: 'Outras categorias', value: round2(rest) }];
}

function monthlyFlow(movements, nowTs, months = 6) {
  const p = zonedParts(nowTs);
  const buckets = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(p.year, p.month - 1 - i, 1));
    buckets.push({
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1,
      label: `${MONTHS_PT[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`,
      entradas: 0, saidas: 0,
    });
  }
  const byKey = new Map(buckets.map((b) => [`${b.year}-${b.month}`, b]));
  for (const m of movements) {
    if (m.type !== 'entrada' && m.type !== 'saida') continue; // ajuste não é compra nem venda
    if (String(m.reason || '').trim().toLowerCase() === 'estoque inicial') continue; // saldo de abertura não é compra do mês
    const mp = zonedParts(m.createdAt);
    const bucket = byKey.get(`${mp.year}-${mp.month}`);
    if (!bucket) continue;
    if (m.type === 'entrada') bucket.entradas += Number(m.quantity) || 0;
    else bucket.saidas += Number(m.quantity) || 0;
  }
  return buckets.map((b) => ({ ...b, entradas: round3(b.entradas), saidas: round3(b.saidas) }));
}

const SITUATION_ORDER = ['OK', 'Acabando', 'Sem estoque', 'Parado', 'Vencendo'];
const SITUATION_COLORS = { OK: '16A34A', Acabando: 'F97316', 'Sem estoque': 'DC2626', Parado: '64748B', Vencendo: 'FBBF24' };
function situationCounts(insights) {
  const counts = new Map(SITUATION_ORDER.map((s) => [s, 0]));
  for (const p of insights) {
    const key = p.situation === 'Vencido' ? 'Vencendo' : p.situation;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return SITUATION_ORDER.map((name) => ({ name, value: counts.get(name) || 0 }));
}

// ------------------------------------------------------------------ abas
const badgeStyle = (S, situation) => ({
  OK: S.badgeOk, Acabando: S.badgeWarn, 'Sem estoque': S.badgeBad,
  Vencido: S.badgeBad, Vencendo: S.badgeWarn, Parado: S.badgeGray,
}[situation] || S.badgeInfo);

function buildResumoSheet(S, ctx) {
  const {
    company, generatedAt, dashboard, insights, categories, flow, situations,
  } = ctx;
  const sum = dashboard.summary;
  const stuckValue = round2(insights.filter((p) => p.stale).reduce((s, p) => s + p.valueCost, 0));
  const potentialProfit = round2(sum.stockValueSale - sum.stockValueCost);
  const avgMargin = sum.stockValueSale > 0 ? potentialProfit / sum.stockValueSale : 0;
  const sheet = new Sheet('Resumo', {
    tabColor: C.orange, showGrid: false,
    widths: Array(12).fill(14),
  });
  sheet.drawing = true;
  sheet.titleBlock(S, {
    title: 'StockTalk — Resumo do estoque',
    subtitle: 'O estoque que explica onde sua empresa perde dinheiro',
    companyName: company.name, generatedAt, lastCol: 11,
  });
  sheet.merge(4, 0, 4, 11).set(4, 0,
    'Este resumo mostra, em linguagem simples, quanto dinheiro está na prateleira, ' +
    'o que está acabando, o que está parado e o que merece atenção primeiro. ' +
    'Os gráficos abaixo são editáveis: clique neles para ver ou mudar os dados.', S.small)
    .height(4, 30);

  // ---- indicadores ----
  sheet.merge(6, 0, 6, 11).set(6, 0, 'Indicadores principais', S.section).height(6, 22);
  sheet.merge(7, 0, 7, 3).set(7, 0, 'Indicador', S.header);
  sheet.merge(7, 4, 7, 5).set(7, 4, 'Valor', S.headerOrange);
  sheet.merge(7, 6, 7, 11).set(7, 6, 'O que isso significa', S.header);
  for (let c = 0; c < 12; c += 1) {
    if (!sheet.rows.get(7)?.cells.has(c)) sheet.set(7, c, null, c >= 4 && c <= 5 ? S.headerOrange : S.header);
  }
  const lastProductRow = ctx.productLastRow;
  const kpis = [
    ['Valor em estoque (pelo custo)', sum.stockValueCost, 'money',
      `Produtos!I${ctx.productTotalRow}`,
      'É o dinheiro que você já gastou e que hoje está parado na prateleira, esperando virar venda.'],
    ['Valor em estoque (pelo preço de venda)', sum.stockValueSale, 'money',
      `Produtos!J${ctx.productTotalRow}`,
      'Se vender tudo pelo preço atual, é quanto entra no caixa (antes de outros custos do negócio).'],
    ['Lucro potencial do estoque atual', potentialProfit, 'money', 'E9-E8',
      'Diferença entre o preço de venda e o custo do que está em estoque. É a margem bruta guardada na prateleira.'],
    ['Margem média potencial', avgMargin, 'pct', 'IF(E9=0,0,E10/E9)',
      'De cada R$ 100 vendidos desse estoque, quantos sobram depois de pagar o custo da mercadoria.'],
    ['Produtos cadastrados', sum.totalProducts, 'int', null,
      'Quantidade de itens diferentes que você controla no StockTalk.'],
    ['Unidades em estoque', sum.totalUnits, 'qty',
      lastProductRow >= 5 ? `SUM(Produtos!E5:E${lastProductRow})` : null,
      'Soma de todas as peças/unidades guardadas, de todos os produtos.'],
    ['Produtos acabando', sum.lowStockCount, 'int', null,
      'Itens sem estoque, abaixo do mínimo ou que acabam em até 14 dias no ritmo atual. São os primeiros para repor.'],
    ['Produtos sem estoque', sum.outOfStockCount, 'int', null,
      'Itens zerados: quem pedir agora fica sem, e a venda se perde.'],
    ['Produtos vencendo (até 30 dias)', sum.expiringCount, 'int', null,
      'Itens com validade perto ou vencida. Se não girarem, viram perda.'],
    ['Produtos parados (45+ dias sem vender)', sum.staleCount, 'int', null,
      `Itens que não vendem há pelo menos 45 dias. Hoje eles seguram ${fmtMoney(stuckValue)} em custo — dinheiro preso. Promoção ou troca com o fornecedor podem destravar.`],
  ];
  kpis.forEach(([label, value, format, formula, meaning], i) => {
    const row = 8 + i;
    const alt = i % 2 === 1;
    sheet.merge(row, 0, row, 3).set(row, 0, label, alt ? S.textBoldAlt : S.textBold);
    sheet.merge(row, 4, row, 5);
    const valueStyle = { money: S.moneyBold, pct: S.pct, int: S.int, qty: S.qty }[format];
    if (formula) sheet.formula(row, 4, formula, value, valueStyle);
    else sheet.set(row, 4, value, valueStyle);
    sheet.merge(row, 6, row, 11).set(row, 6, meaning, alt ? S.textAlt : S.text);
    for (let c = 0; c < 12; c += 1) {
      if (!sheet.rows.get(row)?.cells.has(c)) {
        sheet.set(row, c, null, c >= 4 && c <= 5 ? S.moneyBold : (alt ? S.textAlt : S.text));
      }
    }
    sheet.height(row, 30);
  });

  // ---- leitura rápida ----
  const phrases = [];
  if (!insights.length) {
    phrases.push('Ainda não há produtos cadastrados. Cadastre os primeiros itens no StockTalk e exporte de novo para ver o diagnóstico completo.');
  } else {
    phrases.push(
      `Hoje sua prateleira guarda ${fmtMoney(sum.stockValueCost)} em custo, que podem virar ` +
      `${fmtMoney(sum.stockValueSale)} em vendas — lucro potencial de ${fmtMoney(potentialProfit)}.`
    );
    if (sum.outOfStockCount || sum.lowStockCount) {
      phrases.push(
        `Atenção à reposição: ${sum.lowStockCount} ${plural(sum.lowStockCount, 'produto está', 'produtos estão')} acabando` +
        (sum.outOfStockCount ? `, e ${sum.outOfStockCount} já ${plural(sum.outOfStockCount, 'zerou', 'zeraram')}` : '') +
        '. A aba "Alertas e recomendações" diz o que comprar primeiro e quanto.'
      );
    } else {
      phrases.push('Nenhum produto está acabando agora. O estoque está cobrindo bem o ritmo de vendas.');
    }
    if (sum.staleCount) {
      phrases.push(
        `${sum.staleCount} ${plural(sum.staleCount, 'produto está parado', 'produtos estão parados')} há 45 dias ou mais, ` +
        `segurando ${fmtMoney(stuckValue)}. Uma promoção bem feita transforma esse dinheiro preso em caixa.`
      );
    }
    if (sum.expiringCount) {
      phrases.push(
        `${sum.expiringCount} ${plural(sum.expiringCount, 'produto vence', 'produtos vencem')} em até 30 dias (ou já venceu). ` +
        'Priorize vender esses itens antes que virem perda.'
      );
    }
    if (dashboard.topSellers.length) {
      const top = dashboard.topSellers[0];
      phrases.push(
        `Quem mais vende é "${top.name}", com ${fmtNum(top.unitsSold30d)} ` +
        `${plural(top.unitsSold30d, 'unidade', 'unidades')} nos últimos 30 dias. Garanta que esse item nunca falte.`
      );
    }
  }
  let row = 19;
  sheet.merge(row, 0, row, 11).set(row, 0, 'Leitura rápida (o que fazer com esses números)', S.section).height(row, 22);
  phrases.forEach((phrase) => {
    row += 1;
    sheet.merge(row, 0, row, 11).set(row, 0, `•  ${phrase}`, S.phrase).height(row, 30);
    for (let c = 1; c < 12; c += 1) sheet.set(row, c, null, S.phrase);
  });

  // ---- dashboard de gráficos ----
  row += 2;
  const chartTitleRow = row;
  sheet.merge(row, 0, row, 11).set(row, 0, 'Dashboard visual', S.section).height(row, 22);
  row += 1;
  sheet.merge(row, 0, row, 11).set(row, 0,
    'Quatro gráficos para enxergar o estoque de relance. Eles são gráficos de verdade do Excel: ' +
    'clique para editar, e os dados que alimentam cada um estão nas tabelas logo abaixo dos gráficos.', S.small)
    .height(row, 28);
  const chartTop = row + 1; // primeira linha dos gráficos (1-based)
  const chartMid = chartTop + 16;
  const chartBottom = chartMid + 16;
  for (let r = chartTop; r < chartBottom; r += 1) sheet.height(r, 15);

  // ---- dados dos gráficos (visíveis e editáveis) ----
  const dataTitleRow = chartBottom + 1;
  sheet.merge(dataTitleRow, 0, dataTitleRow, 11)
    .set(dataTitleRow, 0, 'Dados dos gráficos (edite aqui e os gráficos acompanham)', S.section)
    .height(dataTitleRow, 22);
  const headRow = dataTitleRow + 1;
  const firstData = headRow + 1;
  const tables = [
    { col: 0, title: 'Valor em estoque por categoria', headers: ['Categoria', 'Valor (custo)'], rows: categories.map((c) => [c.name, c.value]), format: 'money' },
    {
      col: 3, title: 'Produtos mais vendidos (30 dias)', headers: ['Produto', 'Unidades vendidas'],
      rows: (dashboard.topSellers.length ? dashboard.topSellers : [{ name: 'Sem vendas no período', unitsSold30d: 0 }])
        .map((t) => [t.name, t.unitsSold30d]),
      format: 'qty',
    },
    {
      col: 6, title: 'Entradas x saídas por mês', headers: ['Mês', 'Entradas', 'Saídas'],
      rows: flow.map((f) => [f.label, f.entradas, f.saidas]), format: 'qty', wide: 3,
    },
    {
      col: 10, title: 'Situação do estoque', headers: ['Situação', 'Produtos'],
      rows: situations.map((s) => [s.name, s.value]), format: 'int',
    },
  ];
  const ranges = {};
  for (const table of tables) {
    const width = table.wide || 2;
    sheet.merge(headRow - 0, table.col, headRow, table.col + width - 1);
    // título da tabela fica na linha do cabeçalho de seção? usamos headRow p/ título e headRow+1 p/ colunas
    sheet.set(headRow, table.col, table.title, S.textBold);
    table.headers.forEach((h, i) => sheet.set(headRow + 1, table.col + i, h, S.header));
    table.rows.forEach((values, i) => {
      const r = firstData + 1 + i;
      values.forEach((v, c) => {
        const style = c === 0 ? S.text : (table.format === 'money' ? S.money : table.format === 'int' ? S.int : S.qty);
        sheet.set(r, table.col + c, v, i % 2 ? (c === 0 ? S.textAlt : style) : style);
      });
    });
    ranges[table.title] = {
      first: firstData + 1,
      last: firstData + table.rows.length,
      col: table.col,
    };
  }
  const noteRow = firstData + 1 + Math.max(...tables.map((t) => t.rows.length)) + 1;
  sheet.merge(noteRow, 0, noteRow, 11).set(noteRow, 0,
    'Entradas são compras/recebimentos e saídas são vendas/perdas registradas no período; ajustes de contagem e o estoque inicial de abertura não entram no gráfico mensal. ' +
    'Valor por categoria usa o preço de custo. Situação conta cada produto uma única vez, na condição mais urgente.', S.small)
    .height(noteRow, 30);

  const ref = (col, r1, r2) => `'Resumo'!$${colName(col)}$${r1}:$${colName(col)}$${r2}`;
  const cat = ranges['Valor em estoque por categoria'];
  const top = ranges['Produtos mais vendidos (30 dias)'];
  const flowR = ranges['Entradas x saídas por mês'];
  const sit = ranges['Situação do estoque'];
  const charts = [
    {
      title: 'Valor em estoque por categoria (custo)', type: 'bar',
      series: [{
        name: 'Valor em estoque', color: C.orange, numFmt: NUM_FMTS.money,
        catRef: ref(cat.col, cat.first, cat.last), cats: categories.map((c) => c.name),
        valRef: ref(cat.col + 1, cat.first, cat.last), vals: categories.map((c) => c.value),
      }],
      valAxisTitle: 'R$ em estoque', valNumFmt: '"R$" #,##0',
      anchor: { from: { col: 0, row: chartTop - 1 }, to: { col: 6, row: chartMid - 1 } },
    },
    {
      title: 'Produtos mais vendidos (últimos 30 dias)', type: 'col',
      series: [{
        name: 'Unidades vendidas', color: C.navy2,
        catRef: ref(top.col, top.first, top.last),
        cats: (dashboard.topSellers.length ? dashboard.topSellers : [{ name: 'Sem vendas no período' }]).map((t) => t.name),
        valRef: ref(top.col + 1, top.first, top.last),
        vals: (dashboard.topSellers.length ? dashboard.topSellers : [{ unitsSold30d: 0 }]).map((t) => t.unitsSold30d),
      }],
      valAxisTitle: 'Unidades vendidas',
      anchor: { from: { col: 6, row: chartTop - 1 }, to: { col: 12, row: chartMid - 1 } },
    },
    {
      title: 'Entradas x saídas por mês (unidades)', type: 'col', legend: true,
      series: [
        {
          name: 'Entradas', color: '16A34A',
          catRef: ref(flowR.col, flowR.first, flowR.last), cats: flow.map((f) => f.label),
          valRef: ref(flowR.col + 1, flowR.first, flowR.last), vals: flow.map((f) => f.entradas),
        },
        {
          name: 'Saídas', color: C.orange,
          catRef: ref(flowR.col, flowR.first, flowR.last), cats: flow.map((f) => f.label),
          valRef: ref(flowR.col + 2, flowR.first, flowR.last), vals: flow.map((f) => f.saidas),
        },
      ],
      valAxisTitle: 'Unidades',
      anchor: { from: { col: 0, row: chartMid - 1 }, to: { col: 6, row: chartBottom - 1 } },
    },
    {
      title: 'Situação do estoque (produtos)', type: 'doughnut', legend: true,
      series: [{
        name: 'Produtos',
        pointColors: situations.map((s) => SITUATION_COLORS[s.name]),
        dataLabels: { percent: true },
        catRef: ref(sit.col, sit.first, sit.last), cats: situations.map((s) => s.name),
        valRef: ref(sit.col + 1, sit.first, sit.last), vals: situations.map((s) => s.value),
      }],
      anchor: { from: { col: 6, row: chartMid - 1 }, to: { col: 12, row: chartBottom - 1 } },
    },
  ];
  return { sheet, charts };
}

function buildProdutosSheet(S, ctx) {
  const { company, generatedAt, insights } = ctx;
  const sheet = new Sheet('Produtos', {
    tabColor: C.navy2,
    widths: [34, 14, 18, 10, 12, 12, 14, 14, 16, 16, 12, 13, 15, 15],
  });
  sheet.titleBlock(S, {
    title: 'StockTalk — Produtos e saldos',
    subtitle: 'Cada produto, quanto tem, quanto vale e como está a situação',
    companyName: company.name, generatedAt, lastCol: 13,
  });
  const headers = [
    'Produto', 'Código (SKU)', 'Categoria', 'Unidade', 'Saldo atual', 'Estoque mínimo',
    'Preço de custo', 'Preço de venda', 'Valor em estoque (custo)',
    'Valor em estoque (venda)', 'Margem', 'Validade', 'Situação', 'Vendas (30 dias)',
  ];
  headers.forEach((h, i) => sheet.set(4, i, h, S.header));
  sheet.height(4, 36);
  const sorted = [...insights].sort((a, b) => b.valueCost - a.valueCost || a.name.localeCompare(b.name, 'pt-BR'));
  sorted.forEach((p, i) => {
    const row = 5 + i;
    const alt = i % 2 === 1;
    const t = alt ? S.textAlt : S.text;
    sheet.set(row, 0, p.name, alt ? S.textBoldAlt : S.textBold);
    sheet.set(row, 1, p.sku || '', t);
    sheet.set(row, 2, p.category || 'Sem categoria', t);
    sheet.set(row, 3, p.unit || 'un', alt ? S.centerAlt : S.center);
    sheet.set(row, 4, p.qty, alt ? S.qtyAlt : S.qty);
    sheet.set(row, 5, Number(p.minStock) || 0, alt ? S.qtyAlt : S.qty);
    sheet.set(row, 6, p.cost, alt ? S.moneyAlt : S.money);
    sheet.set(row, 7, p.sale, alt ? S.moneyAlt : S.money);
    sheet.formula(row, 8, `E${row}*G${row}`, p.valueCost, alt ? S.moneyAlt : S.money);
    sheet.formula(row, 9, `E${row}*H${row}`, p.valueSale, alt ? S.moneyAlt : S.money);
    if (p.margin == null) sheet.set(row, 10, '—', alt ? S.centerAlt : S.center);
    else sheet.formula(row, 10, `IF(H${row}=0,0,(H${row}-G${row})/H${row})`, p.margin, alt ? S.pctAlt : S.pct);
    const exp = p.expiresAt ? dateSerial(p.expiresAt) : null;
    if (exp == null) sheet.set(row, 11, '—', alt ? S.centerAlt : S.center);
    else sheet.set(row, 11, exp, alt ? S.dateAlt : S.date);
    sheet.set(row, 12, p.situation, badgeStyle(S, p.situation));
    sheet.set(row, 13, p.unitsSold30d, alt ? S.qtyAlt : S.qty);
    sheet.height(row, 18);
  });
  const totalRow = 5 + sorted.length;
  sheet.merge(totalRow, 0, totalRow, 3).set(totalRow, 0, 'TOTAL DO ESTOQUE', S.totalLabel);
  for (let c = 1; c < 14; c += 1) sheet.set(totalRow, c, null, S.totalLabel);
  if (sorted.length) {
    sheet.formula(totalRow, 4, `SUM(E5:E${totalRow - 1})`,
      round3(sorted.reduce((s, p) => s + p.qty, 0)), S.totalQty);
    sheet.formula(totalRow, 8, `SUM(I5:I${totalRow - 1})`,
      round2(sorted.reduce((s, p) => s + p.valueCost, 0)), S.totalMoney);
    sheet.formula(totalRow, 9, `SUM(J5:J${totalRow - 1})`,
      round2(sorted.reduce((s, p) => s + p.valueSale, 0)), S.totalMoney);
  } else {
    sheet.set(totalRow, 4, 0, S.totalQty).set(totalRow, 8, 0, S.totalMoney).set(totalRow, 9, 0, S.totalMoney);
    sheet.merge(totalRow + 2, 0, totalRow + 2, 13)
      .set(totalRow + 2, 0, 'Nenhum produto cadastrado ainda. Cadastre no StockTalk e exporte de novo.', S.small);
  }
  sheet.height(totalRow, 22);
  sheet.freeze = { x: 0, y: 4 };
  sheet.printTitles = '1:4';
  if (sorted.length) sheet.filterRef = `A4:N${totalRow - 1}`;
  return { sheet, totalRow, lastRow: totalRow - 1 };
}

const MOVEMENT_LABEL = { entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste' };
function buildMovimentacoesSheet(S, ctx) {
  const { company, generatedAt, movements } = ctx;
  const sheet = new Sheet('Movimentações', {
    tabColor: '2563EB',
    widths: [19, 34, 13, 14, 14, 15, 20, 34, 22],
  });
  sheet.titleBlock(S, {
    title: 'StockTalk — Movimentações',
    subtitle: 'Histórico completo: o que entrou, o que saiu, quem mexeu e quando',
    companyName: company.name, generatedAt, lastCol: 8,
  });
  const headers = ['Data e hora', 'Produto', 'Tipo', 'Quantidade', 'Variação no saldo',
    'Saldo depois', 'Motivo', 'Observação', 'Quem mexeu'];
  headers.forEach((h, i) => sheet.set(4, i, h, S.header));
  sheet.height(4, 32);
  const sorted = [...movements].sort((a, b) => b.createdAt - a.createdAt);
  sorted.forEach((m, i) => {
    const row = 5 + i;
    const alt = i % 2 === 1;
    const t = alt ? S.textAlt : S.text;
    sheet.set(row, 0, excelSerial(m.createdAt), alt ? S.datetimeAlt : S.datetime);
    sheet.set(row, 1, m.productName || '', alt ? S.textBoldAlt : S.textBold);
    sheet.set(row, 2, MOVEMENT_LABEL[m.type] || m.type,
      m.type === 'entrada' ? S.badgeOk : m.type === 'saida' ? S.badgeWarn : S.badgeInfo);
    sheet.set(row, 3, Number(m.quantity) || 0, alt ? S.qtyAlt : S.qty);
    sheet.set(row, 4, Number(m.delta) || 0, alt ? S.qtyAlt : S.qty);
    sheet.set(row, 5, Number(m.balanceAfter) || 0, alt ? S.qtyAlt : S.qty);
    sheet.set(row, 6, m.reason || '', t);
    sheet.set(row, 7, m.note || '', t);
    sheet.set(row, 8, m.userName || '', t);
    sheet.height(row, 18);
  });
  if (!sorted.length) {
    sheet.merge(6, 0, 6, 8)
      .set(6, 0, 'Nenhuma movimentação registrada ainda. Entradas e saídas feitas no StockTalk aparecem aqui.', S.small);
  }
  sheet.freeze = { x: 0, y: 4 };
  sheet.printTitles = '1:4';
  if (sorted.length) sheet.filterRef = `A4:I${4 + sorted.length}`;
  return sheet;
}

const ALERT_ACTION = {
  sem_estoque: (p, low) => `Repor agora${low ? `: comprar pelo menos ${fmtNum(low.suggestedPurchase)} ${p?.unit || 'un'}` : ''}. Enquanto estiver zerado, cada pedido é uma venda perdida.`,
  acabando: (p, low) => `Comprar em breve${low ? `: sugestão de ${fmtNum(low.suggestedPurchase)} ${p?.unit || 'un'} para cobrir as próximas semanas` : ''}. Não espere zerar.`,
  abaixo_minimo: (p, low) => `Repor até passar do mínimo${low ? `: sugestão de ${fmtNum(low.suggestedPurchase)} ${p?.unit || 'un'}` : ''}.`,
  vencendo: () => 'Priorizar a venda deste item (vitrine, promoção ou combo). Se já venceu, retire da venda e registre a perda no StockTalk.',
  parado: () => 'Destravar o dinheiro preso: promoção, combo com item que vende, ou negociar troca/devolução com o fornecedor. Evite recomprar até girar.',
  mais_vendido: () => 'Proteger o campeão de vendas: mantenha saldo folgado e negocie melhor preço de compra pelo volume.',
  valor: () => 'Acompanhar esse valor toda semana: estoque saudável gira; estoque parado consome caixa.',
};
const SEVERITY_LABEL = { alta: 'Alta', media: 'Média', info: 'Info' };
function buildAlertasSheet(S, ctx) {
  const { company, generatedAt, dashboard, insights } = ctx;
  const sheet = new Sheet('Alertas e recomendações', {
    tabColor: 'DC2626',
    widths: [14, 32, 40, 58, 58],
  });
  sheet.titleBlock(S, {
    title: 'StockTalk — Alertas e recomendações',
    subtitle: 'O que merece atenção, por quê, e qual é a ação sugerida para cada item',
    companyName: company.name, generatedAt, lastCol: 4,
  });
  ['Prioridade', 'Produto', 'Alerta', 'O que significa', 'Ação sugerida']
    .forEach((h, i) => sheet.set(4, i, h, S.header));
  sheet.height(4, 30);
  const byId = new Map(insights.map((p) => [p.id, p]));
  const lowById = new Map(dashboard.lowStock.map((p) => [p.id, p]));
  const alerts = dashboard.alerts;
  alerts.forEach((alert, i) => {
    const row = 5 + i;
    const alt = i % 2 === 1;
    const product = alert.productId ? byId.get(alert.productId) : null;
    sheet.set(row, 0, SEVERITY_LABEL[alert.severity] || alert.severity,
      alert.severity === 'alta' ? S.badgeBad : alert.severity === 'media' ? S.badgeWarn : S.badgeInfo);
    sheet.set(row, 1, product ? product.name : 'Estoque todo', alt ? S.textBoldAlt : S.textBold);
    sheet.set(row, 2, alert.title, alt ? S.textAlt : S.text);
    sheet.set(row, 3, alert.message, alt ? S.textAlt : S.text);
    const actionFn = ALERT_ACTION[alert.kind] || (() => 'Confira o produto no StockTalk e decida a próxima ação.');
    sheet.set(row, 4, actionFn(product, lowById.get(alert.productId)), alt ? S.textAlt : S.text);
    const longest = Math.max(alert.title.length / 38, alert.message.length / 55,
      actionFn(product, lowById.get(alert.productId)).length / 55);
    sheet.height(row, Math.max(36, Math.ceil(longest) * 17));
  });
  if (!alerts.length) {
    sheet.merge(6, 0, 6, 4)
      .set(6, 0, 'Nenhum alerta no momento. 🎉 Nenhum produto acabando, vencendo ou parado além do normal.', S.small);
  }
  sheet.freeze = { x: 0, y: 4 };
  sheet.printTitles = '1:4';
  if (alerts.length) sheet.filterRef = `A4:E${4 + alerts.length}`;
  return sheet;
}

function buildComoLerSheet(S, ctx) {
  const { company, generatedAt } = ctx;
  const sheet = new Sheet('Como ler esta planilha', {
    tabColor: '16A34A', showGrid: false, widths: [34, 86, 24],
  });
  sheet.titleBlock(S, {
    title: 'Como ler esta planilha',
    subtitle: 'Um guia rápido, sem economês, para entender cada aba e cada número',
    companyName: company.name, generatedAt, lastCol: 2,
  });
  let row = 5;
  const section = (title) => {
    sheet.merge(row, 0, row, 1).set(row, 0, title, S.section).height(row, 24);
    row += 1;
  };
  const item = (term, text) => {
    sheet.set(row, 0, term, S.textBold);
    sheet.set(row, 1, text, S.text);
    sheet.height(row, Math.max(30, Math.ceil(text.length / 105) * 18));
    row += 1;
  };
  section('As abas, uma por uma');
  item('Resumo',
    'A foto geral do estoque: indicadores com explicação em frase simples, leitura rápida do que fazer e o dashboard com 4 gráficos. Comece sempre por aqui.');
  item('Produtos',
    'A lista completa de produtos com saldo, preços, valor em estoque e situação. A linha TOTAL no fim soma tudo. Use os filtros do cabeçalho para achar um produto ou uma categoria.');
  item('Movimentações',
    'O extrato do estoque, igual extrato de banco: cada entrada, saída e ajuste, com data, motivo e quem mexeu. Serve para conferir divergências e entender para onde a mercadoria foi.');
  item('Alertas e recomendações',
    'A lista do que fazer, em ordem de prioridade: o que repor, o que está vencendo e onde o dinheiro está preso, cada um com uma ação sugerida.');
  item('Como ler esta planilha',
    'Esta aba. Se algum número parecer estranho, a explicação dele está aqui.');

  section('Os indicadores do Resumo');
  item('Valor em estoque (custo)',
    'Saldo de cada produto multiplicado pelo preço de custo, somado. É o dinheiro que já saiu do caixa e está na prateleira.');
  item('Valor em estoque (venda)',
    'O mesmo saldo multiplicado pelo preço de venda: quanto entra se vender tudo pelo preço atual.');
  item('Lucro potencial e margem',
    'Venda menos custo. A margem mostra, de cada R$ 100 vendidos, quantos sobram depois do custo da mercadoria (antes de aluguel, salários e outros custos).');
  item('Acabando',
    'Produto sem estoque, abaixo do estoque mínimo que você definiu, ou que acaba em até 14 dias se as vendas continuarem no ritmo dos últimos 30 dias.');
  item('Parado / dinheiro preso',
    'Produto com saldo que não vende há 45 dias ou mais. O valor preso é o saldo vezes o custo: dinheiro que poderia estar no caixa.');
  item('Vencendo',
    'Produto com validade em até 30 dias ou já vencida e ainda com saldo. Precisa girar rápido ou vira perda.');

  section('Os gráficos do dashboard');
  item('Valor por categoria',
    'Mostra em quais categorias o dinheiro está concentrado. Se uma categoria domina e vende pouco, pode ser excesso de compra nela.');
  item('Mais vendidos',
    'Os 5 produtos que mais saíram nos últimos 30 dias. São os que nunca podem faltar.');
  item('Entradas x saídas por mês',
    'Compara, mês a mês, quantas unidades entraram (compras) e saíram (vendas e perdas). Entrada maior que saída por vários meses seguidos significa estoque inchando e caixa apertando.');
  item('Situação do estoque',
    'Quantos produtos estão OK, acabando, sem estoque, parados ou vencendo. Cada produto conta uma vez só, na situação mais urgente. O ideal é a fatia verde (OK) dominar.');

  section('Dicas de uso');
  item('Os gráficos são editáveis',
    'Clique num gráfico para mudar tipo, cores e dados. As tabelas "Dados dos gráficos", no fim da aba Resumo, alimentam os gráficos: editar os valores ali atualiza o desenho.');
  item('Fórmulas de verdade',
    'Na aba Produtos, valor em estoque e margem são fórmulas: se você corrigir um preço ou saldo na planilha, os totais acompanham. Mas lembre que a fonte oficial é o StockTalk — corrija lá também.');
  item('Exporte com frequência',
    'Uma exportação por semana cria um histórico do negócio: dá para comparar o valor em estoque e os produtos parados ao longo do tempo.');
  item('Seus dados são seus',
    'Esta planilha contém só os dados da sua empresa. Guarde o arquivo com cuidado: ele mostra preços de custo e saldos.');
  return sheet;
}

// ------------------------------------------------------------------ montagem
export function buildStockWorkbook({ company, products, movements, generatedAt = Date.now() }) {
  const dashboard = buildDashboard(products, movements, generatedAt);
  const insights = productInsights(products, movements, generatedAt);
  const ctx = {
    company, generatedAt, dashboard, insights, movements,
    categories: categoryValues(insights),
    flow: monthlyFlow(movements, generatedAt),
    situations: situationCounts(insights),
  };
  const sb = new StyleBook();
  const S = makeStyles(sb);

  // Produtos primeiro: o Resumo usa a linha de total nas fórmulas.
  const produtos = buildProdutosSheet(S, ctx);
  ctx.productTotalRow = produtos.totalRow;
  ctx.productLastRow = produtos.lastRow;
  const resumo = buildResumoSheet(S, ctx);
  const sheets = [
    resumo.sheet,
    produtos.sheet,
    buildMovimentacoesSheet(S, ctx),
    buildAlertasSheet(S, ctx),
    buildComoLerSheet(S, ctx),
  ];
  const charts = resumo.charts;

  const sheetEntries = sheets.map((sheet, i) =>
    `<sheet name="${escXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
  const workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<fileVersion appName="StockTalk"/>' +
    '<workbookPr/>' +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="18000" windowHeight="10000"/></bookViews>` +
    `<sheets>${sheetEntries}</sheets>` +
    (sheets.some((sh) => sh.printTitles)
      ? '<definedNames>' + sheets.map((sh, i) => sh.printTitles
        ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${escXml(sh.name)}'!$${sh.printTitles.split(':')[0]}:$${sh.printTitles.split(':')[1]}</definedName>`
        : '').join('') + '</definedNames>'
      : '') +
    '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>';
  const workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) =>
      `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    ).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets.map((_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    ).join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    charts.map((_, i) =>
      `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`
    ).join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>';
  const isoNow = new Date(generatedAt).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const coreXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>StockTalk — estoque de ${escXml(company.name)}</dc:title>` +
    '<dc:creator>StockTalk</dc:creator><cp:lastModifiedBy>StockTalk</cp:lastModifiedBy>' +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>` +
    '</cp:coreProperties>';
  const appXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    '<Application>StockTalk</Application></Properties>';

  const files = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'docProps/core.xml', data: coreXml },
    { name: 'docProps/app.xml', data: appXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: sb.xml() },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheet.xml() })),
    {
      name: 'xl/worksheets/_rels/sheet1.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'xl/drawings/drawing1.xml',
      data: drawingXml(charts.map((chart, i) => ({ chartId: i + 1, ...chart.anchor }))),
    },
    {
      name: 'xl/drawings/_rels/drawing1.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        charts.map((_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${i + 1}.xml"/>`
        ).join('') +
        '</Relationships>',
    },
    ...charts.map((chart, i) => ({ name: `xl/charts/chart${i + 1}.xml`, data: chartXml(chart) })),
  ];
  return zipFiles(files);
}

export function exportFileName(companyName, generatedAt = Date.now()) {
  const slug = String(companyName || 'minha-empresa')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'minha-empresa';
  return `stocktalk-${slug}-${exportDateStamp(generatedAt)}.xlsx`;
}
