import JSZip from 'jszip';
import type { Row } from '../engine/engine';
import type { CsvColumn } from './export';

/** A sheet of Excel holds this many rows, the header among them. */
export const SHEET_ROWS = 1_048_576;
const CELL_TEXT = 32_767;
/** Excel keeps 15 digits: a longer whole number (an account or order number) is written as text, or its end would become zeros. */
const EXACT = 999_999_999_999_999;
const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d):(\d\d)(?:\.\d+)?)?$/;
/** Excel counts days from here; before March 1900 its calendar is wrong by a day. */
const FIRST_DAY = Date.UTC(1900, 2, 1);
const EPOCH = Date.UTC(1899, 11, 30);
const LITERAL = '(?:[ ()-]|\\\\?[$₹€£¥]|"[^"\\\\]*"|\\[\\$[^\\]"-]+\\])*';
const SECTION = new RegExp(`^${LITERAL}(?:#,)?#*0+(?:\\.[0#]+)?%?${LITERAL}$`);
/**
 * A number format as Excel's, or undefined when it isn't surely the same there: the plain number is then shown. Excel
 * calls a whole workbook damaged over one format it can't read.
 */
export function excelFormat(format: string): string | undefined {
  const parts = format.split(';');
  if (parts.length > 3 || !parts.every((p) => SECTION.test(p))) return undefined;
  return format.replace(/"[^"]*"|\[[^\]]*\]|\\?([$₹€£¥])/g, (all, sign?: string) => (sign ? `"${sign}"` : all));
}

/** Text as XML. Characters XML cannot hold are written the way Excel writes them (_x0001_). */
const xml = (s: string) => s
  .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000D\u000E-\u001F\uFFFE\uFFFF]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 0 → A, 26 → AA. */
export function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** An ISO date as Excel's day number, or undefined when Excel has none for it. */
export function dayNumber(iso: string): number | undefined {
  const m = ISO.exec(iso);
  if (!m) return undefined;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return ms < FIRST_DAY ? undefined : (ms - EPOCH) / 86_400_000;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

/**
 * The rows as an Excel workbook: numbers, dates and true/false as such, so they can be summed and sorted, under a bold
 * header that stays in view. Rows past the end of a sheet go on in another one. Throws when a text is longer than a
 * cell can hold, as nothing may be cut off unseen.
 */
export async function toXlsx(columns: CsvColumn[], rows: Row[], sheetRows = SHEET_ROWS): Promise<Uint8Array> {
  // Styles 0: plain, 1: header, then one per column that has a format.
  const formats: string[] = [];
  const styles = columns.map((c) => {
    const day = c.format?.replace('[t]', '') ?? '';
    const format = c.date ? (/^[dmy\s\-/.,]+$/.test(day) ? day : 'yyyy-mm-dd') + (rows.some((r) => /[T ](?!00:00:00)/.test(String(r[c.key] ?? ''))) ? ' hh:mm:ss' : '')
      : c.format ? excelFormat(c.format) : undefined;
    return format === undefined ? 0 : formats.push(format) + 1;
  });
  const names = columns.map((_, i) => columnName(i));
  const widths = columns.map((c) => Math.min(60, Math.max(10, c.header.length + 4, ...rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2))));

  const text = (ref: string, s: string, style: number, header: string) => {
    if (s.length > CELL_TEXT) throw new Error(`a text in "${header}" is longer than an Excel cell can hold. Export the data as CSV instead.`);
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xml(s)}</t></is></c>`;
  };
  const cell = (ref: string, v: Row[string] | undefined, i: number): string => {
    if (v === null || v === undefined) return '';
    const s = styles[i] ? ` s="${styles[i]}"` : '';
    if (typeof v === 'boolean') return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
    if (typeof v === 'number') {
      return Number.isFinite(v) && !(Number.isInteger(v) && Math.abs(v) > EXACT) ? `<c r="${ref}"${s}><v>${v}</v></c>` : text(ref, String(v), 0, columns[i].header);
    }
    const day = columns[i].date ? dayNumber(v) : undefined;
    return day === undefined ? text(ref, v, 0, columns[i].header) : `<c r="${ref}"${s}><v>${day}</v></c>`;
  };

  const encoder = new TextEncoder();
  const sheet = (part: Row[]): Uint8Array => {
    // Encoded a piece at a time: a big sheet is longer than one string can be.
    const pieces: Uint8Array[] = [];
    let open = `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`
      + `<row r="1">${columns.map((c, i) => text(`${names[i]}1`, c.header, 1, c.header)).join('')}</row>`;
    part.forEach((r, k) => {
      open += `<row r="${k + 2}">${columns.map((c, i) => cell(`${names[i]}${k + 2}`, r[c.key], i)).join('')}</row>`;
      if (open.length > 1_000_000) { pieces.push(encoder.encode(open)); open = ''; }
    });
    pieces.push(encoder.encode(`${open}</sheetData><autoFilter ref="A1:${names[names.length - 1]}${part.length + 1}"/></worksheet>`));
    const all = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of pieces) { all.set(p, at); at += p.length; }
    return all;
  };

  const zip = new JSZip();
  const count = Math.max(1, Math.ceil(rows.length / (sheetRows - 1)));
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  for (const n of ids) zip.file(`xl/worksheets/sheet${n}.xml`, sheet(rows.slice((n - 1) * (sheetRows - 1), n * (sheetRows - 1))));
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + `${ids.map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>${ids.map((n) => `<sheet name="${n === 1 ? 'Data' : `Data ${n}`}" sheetId="${n}" r:id="rId${n}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${ids.map((n) => `<Relationship Id="rId${n}" Type="${RELS}/worksheet" Target="worksheets/sheet${n}.xml"/>`).join('')}<Relationship Id="rId${count + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `${HEAD}<styleSheet xmlns="${MAIN}">`
    + (formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`).join('')}</numFmts>` : '')
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${formats.length + 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
    + `${formats.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}</cellXfs></styleSheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } }); // much faster than the usual level, for a file a little larger
}
