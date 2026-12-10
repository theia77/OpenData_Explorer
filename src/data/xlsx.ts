import JSZip from 'jszip';
import type { Literal } from '../report/types';
import type { DataColumn } from './steps';
import { importRows, type ColumnProblem, type Dataset, type ImportedTable } from './dataset';

export interface SheetInfo { name: string; rows: number; empty: boolean }
export interface Workbook { fileName: string; sheets: SheetInfo[] }
export interface SheetData { columns: DataColumn[]; rows: Literal[][]; problems: ColumnProblem[] }
export class WorkbookError extends Error {}

const NOT_READABLE = "This file isn't a readable Excel workbook (.xlsx).";
const PASSWORD = 'This workbook is password-protected. Remove the password in Excel and try again.';
const OLD_XLS = "Old .xls workbooks aren't supported. Save it as .xlsx in Excel and try again.";

/** One interpreted cell: text, number, date (already formatted), boolean, or a problem (Excel error / uninterpretable). */
type Cell =
  | { k: 's'; v: string }
  | { k: 'n'; v: number }
  | { k: 'd'; v: string }
  | { k: 'b'; v: boolean }
  | { k: 'p'; noResult?: boolean };

const PROBLEM: Cell = { k: 'p' };
const NO_RESULT: Cell = { k: 'p', noResult: true };

const kids = (el: Element, name: string): Element[] => {
  const out: Element[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n as Element).localName === name) out.push(n as Element);
  }
  return out;
};
const kid = (el: Element, name: string): Element | undefined => kids(el, name)[0];

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new WorkbookError(NOT_READABLE);
  return doc;
}

/** Text of a shared/inline string item: its <t> and rich-text <r><t> parts, not phonetic runs. */
function itemText(el: Element): string {
  let s = '';
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const e = n as Element;
    if (e.localName === 't') s += e.textContent ?? '';
    else if (e.localName === 'r') for (const t of kids(e, 't')) s += t.textContent ?? '';
  }
  return s;
}

const BUILTIN_DATE_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

function isDateFormat(code: string): boolean {
  if (/\[(h+|m+|s+)\]/i.test(code)) return false; // elapsed time is a duration, not a date
  const stripped = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
  return /[dmyhs]/i.test(stripped);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function serialToDateTime(serial: number, date1904: boolean): string | null {
  let base: number;
  if (date1904) base = Date.UTC(1904, 0, 1);
  else if (serial < 0 || (serial >= 60 && serial < 61)) return null; // 60 is Excel's fake 29 Feb 1900
  else base = serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const ms = base + Math.round(serial * 86_400_000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999) return null;
  const milli = d.getUTCMilliseconds();
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    (milli === 0 ? '' : `.${pad(milli, 3)}`)
  );
}

function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ['xl', ...target.split('/')];
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

const MAX_COL = 16384;
const MAX_ROW = 1_048_576;
const MAX_GRID_CELLS = 50_000_000;

/** Parses "B12" into 1-based column and row; anything malformed or beyond Excel's limits makes the file unreadable. */
function parseRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]{1,4})(\d{1,8})$/.exec(ref);
  if (!m) throw new WorkbookError(NOT_READABLE);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(m[2]);
  if (col < 1 || col > MAX_COL || row < 1 || row > MAX_ROW) throw new WorkbookError(NOT_READABLE);
  return { col, row };
}

interface Context { shared: string[]; xfIsDate: boolean[]; date1904: boolean; recalcOnLoad: boolean }

function readCell(c: Element, ctx: Context): Cell | null {
  const t = c.getAttribute('t') ?? 'n';
  const v = kid(c, 'v');
  const raw = v ? (v.textContent ?? '') : null;
  // A formula saved without its result would otherwise load as a blank. An empty text result ("") is a real value.
  // Writers such as XlsxWriter save 0 as a placeholder and ask Excel to recalculate on open.
  if (kid(c, 'f') && (raw === null || (raw === '' && t !== 'str') || (ctx.recalcOnLoad && t === 'n' && raw === '0'))) return NO_RESULT;
  switch (t) {
    case 's': {
      if (raw === null || raw === '') return null;
      const s = ctx.shared[Number(raw)];
      return s === undefined ? PROBLEM : { k: 's', v: s };
    }
    case 'inlineStr': {
      const is = kid(c, 'is');
      return is ? { k: 's', v: itemText(is) } : null;
    }
    case 'str':
      return raw === null ? null : { k: 's', v: raw };
    case 'b':
      if (raw === null || raw === '') return null;
      return raw === '1' || raw === '0' ? { k: 'b', v: raw === '1' } : PROBLEM;
    case 'e':
      return PROBLEM;
    case 'n': {
      if (raw === null || raw.trim() === '') return null;
      const num = Number(raw);
      if (!Number.isFinite(num)) return PROBLEM;
      const xf = Number(c.getAttribute('s') ?? 0);
      if (ctx.xfIsDate[xf]) {
        const d = serialToDateTime(num, ctx.date1904);
        return d === null ? PROBLEM : { k: 'd', v: d };
      }
      return { k: 'n', v: num };
    }
    default:
      return PROBLEM; // unknown cell type: never guess
  }
}

const cellText = (c: Cell): string => {
  switch (c.k) {
    case 's':
    case 'd':
      return c.v;
    case 'n':
      return String(Number(c.v));
    case 'b':
      return c.v ? 'TRUE' : 'FALSE';
    default:
      return '';
  }
};

function dedupe(headers: string[]): string[] {
  const taken = new Set<string>();
  return headers.map((h) => {
    let name = h;
    for (let n = 1; taken.has(name.toLowerCase()); n++) name = `${h}_${n}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

const isInt = (n: number) => Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;

function buildSheet(doc: Document, ctx: Context): SheetData & { rowCount: number; empty: boolean } {
  const sheetData = doc.getElementsByTagNameNS('*', 'sheetData')[0];
  const rowIdx: number[] = [];
  const colIdx: number[] = [];
  const cells: Cell[] = [];
  let lastRow = 0;
  if (sheetData) {
    for (const row of kids(sheetData, 'row')) {
      const rText = row.getAttribute('r');
      const r = rText === null ? lastRow + 1 : Number(rText);
      if (!Number.isInteger(r) || r < 1 || r > MAX_ROW) throw new WorkbookError(NOT_READABLE);
      lastRow = r;
      let lastCol = 0;
      for (const c of kids(row, 'c')) {
        const ref = c.getAttribute('r');
        const col = ref === null ? lastCol + 1 : parseRef(ref).col;
        if (col > MAX_COL) throw new WorkbookError(NOT_READABLE);
        lastCol = col;
        const cell = readCell(c, ctx);
        if (cell) {
          rowIdx.push(r);
          colIdx.push(col);
          cells.push(cell);
        }
      }
    }
  }
  if (cells.length === 0) return { columns: [], rows: [], problems: [], rowCount: 0, empty: true };

  let minR = rowIdx[0];
  let maxR = minR;
  let minC = colIdx[0];
  let maxC = colIdx[0];
  for (let i = 0; i < cells.length; i++) {
    if (rowIdx[i] < minR) minR = rowIdx[i];
    if (rowIdx[i] > maxR) maxR = rowIdx[i];
    if (colIdx[i] < minC) minC = colIdx[i];
    if (colIdx[i] > maxC) maxC = colIdx[i];
  }
  const width = maxC - minC + 1;
  if ((maxR - minR + 1) * width > MAX_GRID_CELLS) {
    const f = new Intl.NumberFormat('en-US');
    throw new WorkbookError(
      `This sheet is too large to open here (${f.format(maxR - minR + 1)} rows by ${f.format(width)} columns). Delete unused rows or columns, or split it into smaller sheets in Excel, then try again.`,
    );
  }
  const grid: (Cell | null)[][] = Array.from({ length: maxR - minR + 1 }, () => new Array<Cell | null>(width).fill(null));
  for (let i = 0; i < cells.length; i++) grid[rowIdx[i] - minR][colIdx[i] - minC] = cells[i];

  const headers = dedupe(
    grid[0].map((c, i) => {
      const text = (c ? cellText(c) : '').trim();
      return text === '' ? `Column${i + 1}` : text;
    }),
  );
  const body = grid.slice(1);
  const columns: DataColumn[] = [];
  const problems: ColumnProblem[] = [];
  const rows: Literal[][] = body.map(() => new Array<Literal>(width).fill(null));
  for (let j = 0; j < width; j++) {
    let bad = 0;
    let unsaved = 0;
    const kinds = new Set<string>();
    let allInt = true;
    for (const r of body) {
      const c = r[j];
      if (!c) continue;
      if (c.k === 'p') {
        if (c.noResult) unsaved++;
        else bad++;
      }
      else {
        kinds.add(c.k);
        if (c.k === 'n' && !isInt(c.v)) allInt = false;
      }
    }
    let type: DataColumn['type'] = 'string';
    if (kinds.size === 1) {
      const k = [...kinds][0];
      if (k === 'b') type = 'boolean';
      else if (k === 'd') type = 'dateTime';
      else if (k === 'n') type = allInt ? 'int64' : 'double';
    }
    columns.push({ name: headers[j], type });
    for (let i = 0; i < body.length; i++) {
      const c = body[i][j];
      if (!c || c.k === 'p') continue;
      rows[i][j] = type === 'string' ? cellText(c) : c.v;
    }
    if (bad > 0) {
      problems.push({
        column: headers[j],
        reason: `${bad} cell(s) in column ${headers[j]} contain Excel errors such as #N/A, so this table can't be used in visuals until the column is removed or fixed in Excel.`,
      });
    }
    if (unsaved > 0) {
      problems.push({
        column: headers[j],
        reason: `${unsaved} cell(s) in column ${headers[j]} are formulas with no saved result, so this table can't be used in visuals until the column is removed or the file is opened and saved in Excel.`,
      });
    }
  }
  return { columns, rows, problems, rowCount: body.length, empty: false };
}

export async function readWorkbook(
  fileName: string,
  bytes: Uint8Array,
): Promise<Workbook & { sheet(name: string): SheetData }> {
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new WorkbookError(/\.xlsx$/i.test(fileName) ? PASSWORD : OLD_XLS);
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new WorkbookError(NOT_READABLE);
  }
  const text = async (path: string): Promise<string | null> => {
    const f = zip.file(path);
    if (!f) return null;
    try {
      return await f.async('string');
    } catch {
      throw new WorkbookError(NOT_READABLE);
    }
  };
  const wbXml = await text('xl/workbook.xml');
  if (wbXml === null) throw new WorkbookError(NOT_READABLE);
  const wb = parseXml(wbXml);
  const relsXml = await text('xl/_rels/workbook.xml.rels');
  const rels = new Map<string, { target: string; type: string }>();
  if (relsXml !== null) {
    for (const r of Array.from(parseXml(relsXml).getElementsByTagNameNS('*', 'Relationship'))) {
      rels.set(r.getAttribute('Id') ?? '', { target: r.getAttribute('Target') ?? '', type: r.getAttribute('Type') ?? '' });
    }
  }
  const pr = wb.getElementsByTagNameNS('*', 'workbookPr')[0];
  const d1904 = pr?.getAttribute('date1904');
  const date1904 = d1904 === '1' || d1904 === 'true';
  const full = wb.getElementsByTagNameNS('*', 'calcPr')[0]?.getAttribute('fullCalcOnLoad');
  const recalcOnLoad = full === '1' || full === 'true';

  const shared: string[] = [];
  const ssXml = await text('xl/sharedStrings.xml');
  if (ssXml !== null) for (const si of Array.from(parseXml(ssXml).getElementsByTagNameNS('*', 'si'))) shared.push(itemText(si));

  const xfIsDate: boolean[] = [];
  const stXml = await text('xl/styles.xml');
  if (stXml !== null) {
    const st = parseXml(stXml);
    const custom = new Map<number, string>();
    const numFmts = st.documentElement ? kid(st.documentElement, 'numFmts') : undefined;
    for (const nf of numFmts ? kids(numFmts, 'numFmt') : []) {
      custom.set(Number(nf.getAttribute('numFmtId')), nf.getAttribute('formatCode') ?? '');
    }
    const cellXfs = st.documentElement ? kid(st.documentElement, 'cellXfs') : undefined;
    if (cellXfs) {
      for (const xf of kids(cellXfs, 'xf')) {
        const id = Number(xf.getAttribute('numFmtId') ?? 0);
        const code = custom.get(id);
        xfIsDate.push(code !== undefined ? isDateFormat(code) : BUILTIN_DATE_IDS.has(id));
      }
    }
  }
  const ctx: Context = { shared, xfIsDate, date1904, recalcOnLoad };

  const sheets: SheetInfo[] = [];
  const data = new Map<string, SheetData>();
  for (const s of Array.from(wb.getElementsByTagNameNS('*', 'sheet'))) {
    const name = s.getAttribute('name') ?? '';
    const rel = rels.get(s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id') ?? '');
    if (!rel || !rel.type.endsWith('/worksheet')) continue; // chartsheets and the like
    const xml = await text(resolveTarget(rel.target));
    if (xml === null) throw new WorkbookError(NOT_READABLE);
    const built = buildSheet(parseXml(xml), ctx);
    sheets.push({ name, rows: built.rowCount, empty: built.empty });
    data.set(name, { columns: built.columns, rows: built.rows, problems: built.problems });
  }
  return {
    fileName,
    sheets,
    sheet(name: string): SheetData {
      const d = data.get(name);
      if (!d) throw new WorkbookError(`Sheet ${name} not found`);
      return d;
    },
  };
}

export function importSheet(
  ds: Dataset,
  book: Awaited<ReturnType<typeof readWorkbook>>,
  sheet: string,
): Promise<ImportedTable> {
  const d = book.sheet(sheet);
  return importRows(ds, sheet, `${book.fileName}, sheet ${sheet}`, d.columns, d.rows, d.problems);
}
