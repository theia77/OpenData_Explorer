import { toSvg } from 'html-to-image';
import { toPng } from './picture';
import { isNative, pickNativeTarget } from '../app/native';
import type { Row } from '../engine/engine';
import { snapshotHtml, type SnapshotPage } from './html';
import { toXlsx } from './xlsxWrite';
import type { Page } from '../report/types';
import { withoutChartMotion } from '../ui/visuals/chartDefaults';

export interface CsvColumn {
  key: string; header: string;
  /** For Excel: the values are dates (ISO text), or numbers shown by this format string. */
  date?: boolean; format?: string;
}

function csvCell(v: Row[string] | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV (CRLF rows) of the raw, unformatted values, with a UTF-8 BOM so Excel reads it correctly. */
export function toCsv(columns: CsvColumn[], rows: Row[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c.key])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * Saves a blob through the browser's download, or in the Windows and Android apps where the person chooses (the only way
 * anything leaves the app; nothing is written to the project).
 */
export async function downloadBlob(blob: Blob, fileName: string): Promise<void> {
  if (isNative()) {
    const write = await pickNativeTarget(fileName);
    await write?.(new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Not at once: iPhones ask first, and read the file only after the answer.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Writes a visual's rows to a file: every row, however many the visual itself draws. `base` is the name without its ending. */
export async function exportData(kind: 'xlsx' | 'csv', columns: CsvColumn[], rows: Row[], base: string): Promise<void> {
  const blob = kind === 'csv' ? new Blob([toCsv(columns, rows)], { type: 'text/csv;charset=utf-8' })
    : new Blob([await toXlsx(columns, rows) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await downloadBlob(blob, `${base}.${kind}`);
}

/**
 * Cancels the positioning of a node inside the canvas, so the picture holds just the node at its own size. The copied
 * style names the position twice, and Chrome goes by the second: with `left` alone the picture is shifted and cut off.
 */
export const capturedStyle: Partial<CSSStyleDeclaration> = { left: '0', top: '0', insetInlineStart: '0', insetBlockStart: '0', transform: 'none' };

/** Marks controls (menus) that must not appear in pictures. */
export const EXPORT_IGNORE_ATTR = 'data-export-ignore';

/** No network: web fonts are not fetched or embedded (report themes use local fonts). */
const imageOptions = {
  pixelRatio: 2,
  skipFonts: true,
  cacheBust: false,
  style: capturedStyle,
  filter: (n: HTMLElement) => !(n.hasAttribute?.(EXPORT_IGNORE_ATTR)),
};

function dataUrlToBlob(url: string): Blob {
  const comma = url.indexOf(',');
  const head = url.slice(5, comma);
  const body = url.slice(comma + 1);
  const mime = head.split(';')[0];
  if (head.includes(';base64')) {
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

export async function exportNodePng(el: HTMLElement, fileName: string): Promise<void> {
  await downloadBlob(dataUrlToBlob(await withoutChartMotion(() => toPng(el, imageOptions))), fileName);
}

export async function exportNodeSvg(el: HTMLElement, fileName: string): Promise<void> {
  await downloadBlob(dataUrlToBlob(await withoutChartMotion(() => toSvg(el, imageOptions))), fileName);
}

/** Returns a page's canvas element once every visual on it has finished loading. */
type RenderPage = (name: string) => Promise<HTMLElement>;

/** Takes a picture of each page in order; stops with an AbortError once `signal` says so. */
async function eachPage(renderPage: RenderPage, pages: Page[], signal: AbortSignal | undefined, use: (page: Page, image: string) => void): Promise<void> {
  const aborted = () => new DOMException('Export cancelled', 'AbortError');
  const abortion = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(aborted());
    signal?.addEventListener('abort', () => reject(aborted()), { once: true });
  });
  abortion.catch(() => {}); // only observed through the races below
  const run = <T,>(p: Promise<T>) => Promise.race([p, abortion]);
  await withoutChartMotion(async () => {
    for (const p of pages) {
      if (signal?.aborted) throw aborted();
      const el = await run(renderPage(p.name));
      use(p, await run(toPng(el, { ...imageOptions, width: p.width, height: p.height })));
    }
  });
  if (signal?.aborted) throw aborted();
}

/**
 * One PDF page per report page, in order, sized to the page's own aspect ratio (px units) and oriented by its shape,
 * the page picture filling it.
 */
export async function exportReportPdf(renderPage: RenderPage, pages: Page[], fileName: string, signal?: AbortSignal): Promise<void> {
  if (pages.length === 0) return;
  const { jsPDF } = await import('jspdf');
  let doc: InstanceType<typeof jsPDF> | undefined;
  await eachPage(renderPage, pages, signal, (p, image) => {
    // jsPDF swaps the format's sides to match the orientation, so it must follow the page's own shape.
    const o = p.width >= p.height ? 'landscape' : 'portrait';
    if (!doc) doc = new jsPDF({ orientation: o, unit: 'px', format: [p.width, p.height], compress: true });
    else doc.addPage([p.width, p.height], o);
    doc.addImage(image, 'PNG', 0, 0, p.width, p.height);
  });
  await downloadBlob(doc!.output('blob'), fileName);
}

/** The report as one web page with a tab for each page. `contents` says in words what is on a page, for screen readers. */
export async function exportReportHtml(
  renderPage: RenderPage, pages: Page[], title: string, contents: (p: Page) => string[], fileName: string, signal?: AbortSignal,
): Promise<void> {
  if (pages.length === 0) return;
  const shots: SnapshotPage[] = [];
  await eachPage(renderPage, pages, signal, (p, image) => shots.push({ name: p.displayName, width: p.width, height: p.height, image, contents: contents(p) }));
  await downloadBlob(new Blob([snapshotHtml(title, new Date(), shots)], { type: 'text/html;charset=utf-8' }), fileName);
}
