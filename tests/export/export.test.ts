// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  toPng: vi.fn(async () => 'data:image/png;base64,AAAA'),
  toSvg: vi.fn(async () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg a="1"/>')}`),
  docs: [] as { ctorArgs: unknown[]; addPage: ReturnType<typeof vi.fn>; addImage: ReturnType<typeof vi.fn>; output: ReturnType<typeof vi.fn> }[],
}));
vi.mock('html-to-image', () => ({ toSvg: h.toSvg }));
vi.mock('../../src/export/picture', () => ({ toPng: h.toPng }));
vi.mock('jspdf', () => ({
  jsPDF: class {
    addPage = vi.fn();
    addImage = vi.fn();
    output = vi.fn(() => new Blob(['pdf'], { type: 'application/pdf' }));
    constructor(...args: unknown[]) { h.docs.push({ ctorArgs: args, addPage: this.addPage, addImage: this.addImage, output: this.output }); }
  },
}));

import {
  capturedStyle, downloadBlob, exportNodePng, exportNodeSvg, exportReportPdf, toCsv,
} from '../../src/export/export';
import type { Page } from '../../src/report/types';

const page = (name: string, width: number, height: number) => ({ name, displayName: name, width, height, visuals: [], filters: [] }) as Page;

describe('toCsv', () => {
  test('csvQuotesAndBom', () => {
    const csv = toCsv([{ key: 'a', header: 'A' }, { key: 'b', header: 'B' }], [{ a: 'a,"b"', b: null }, { a: 1.5, b: true }]);
    expect(csv.charAt(0)).toBe('﻿');
    expect(csv.slice(1)).toBe('A,B\r\n"a,""b""",\r\n1.5,true\r\n');
  });
  test('quotes line breaks', () => {
    expect(toCsv([{ key: 'a', header: 'a' }], [{ a: 'x\ny' }]).slice(1)).toBe('a\r\n"x\ny"\r\n');
  });
  test('csvHeadersUseDisplayNames', () => {
    const csv = toCsv([{ key: 'm0', header: 'Total, parcels' }], [{ m0: 3 }]);
    expect(csv.slice(1).split('\r\n')[0]).toBe('"Total, parcels"');
    expect(csv).not.toContain('m0');
  });
});

describe('downloadBlob', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  test('creates an object URL, clicks an anchor with the file name, then revokes the URL after the click is handled', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this); });
    const blob = new Blob(['x']);
    downloadBlob(blob, 'a.csv');
    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('a.csv');
    expect(clicked[0].href).toBe('blob:x');
    // Revoking synchronously can cancel the download in some browsers: it waits for the next task.
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:x');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

describe('image export', () => {
  const saved: { blob: Blob; name: string }[] = [];
  beforeEach(() => {
    saved.length = 0; h.docs.length = 0; h.toPng.mockClear(); h.toSvg.mockClear();
    Object.assign(URL, { createObjectURL: (b: Blob) => { saved.push({ blob: b, name: '' }); return 'blob:y'; }, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved[saved.length - 1].name = this.download; });
  });
  afterEach(() => vi.restoreAllMocks());

  test('exportNodePng downloads the PNG without fetching fonts', async () => {
    await exportNodePng(document.createElement('div'), 'v.png');
    const opts = (h.toPng.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(opts.skipFonts).toBe(true);
    expect(opts.style).toEqual(capturedStyle);
    expect(saved[0].name).toBe('v.png');
    expect(saved[0].blob.type).toBe('image/png');
  });

  test('exportNodeSvg downloads the decoded SVG text', async () => {
    await exportNodeSvg(document.createElement('div'), 'v.svg');
    expect(saved[0].name).toBe('v.svg');
    expect(saved[0].blob.type).toBe('image/svg+xml');
    const text = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(saved[0].blob);
    });
    expect(text).toBe('<svg a="1"/>');
  });

  test('exportReportPdf: one landscape page per report page sized to its aspect ratio', async () => {
    const pages = [page('p1', 1280, 720), page('p2', 1000, 500), page('p3', 1280, 720)];
    const els: Record<string, HTMLElement> = {};
    const renderPage = vi.fn(async (name: string) => (els[name] = document.createElement('div')));
    await exportReportPdf(renderPage, pages, 'r.pdf');
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual(['p1', 'p2', 'p3']);
    expect(h.toPng).toHaveBeenCalledTimes(3);
    expect((h.toPng.mock.calls[1] as unknown[])[0]).toBe(els.p2);
    const [doc] = h.docs;
    expect(doc.ctorArgs).toEqual([{ orientation: 'landscape', unit: 'px', format: [1280, 720], compress: true }]);
    expect(doc.addPage.mock.calls).toEqual([[[1000, 500], 'landscape'], [[1280, 720], 'landscape']]);
    expect(doc.addImage.mock.calls.map((c) => [c[1], c[2], c[3], c[4], c[5]])).toEqual([
      ['PNG', 0, 0, 1280, 720], ['PNG', 0, 0, 1000, 500], ['PNG', 0, 0, 1280, 720],
    ]);
    expect(saved[0].name).toBe('r.pdf');
  });

  test('exportReportPdf: portrait pages get portrait orientation', async () => {
    const renderPage = vi.fn(async () => document.createElement('div'));
    await exportReportPdf(renderPage, [page('p1', 720, 1280), page('p2', 1280, 720), page('p3', 500, 900)], 'r.pdf');
    const [doc] = h.docs;
    expect(doc.ctorArgs).toEqual([{ orientation: 'portrait', unit: 'px', format: [720, 1280], compress: true }]);
    expect(doc.addPage.mock.calls).toEqual([[[1280, 720], 'landscape'], [[500, 900], 'portrait']]);
  });

  test('cancelling while a page is still rendering rejects with AbortError and saves no file', async () => {
    const ac = new AbortController();
    const renderPage = vi.fn(() => new Promise<HTMLElement>(() => {})); // a page that never finishes loading
    const run = exportReportPdf(renderPage, [page('p1', 1280, 720)], 'r.pdf', ac.signal);
    await Promise.resolve();
    ac.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(saved).toHaveLength(0);
    expect(h.toPng).not.toHaveBeenCalled();
  });

  test('cancelling between pages saves no file', async () => {
    const ac = new AbortController();
    const renderPage = vi.fn(async () => { if (renderPage.mock.calls.length === 2) ac.abort(); return document.createElement('div'); });
    await expect(exportReportPdf(renderPage, [page('p1', 10, 5), page('p2', 10, 5), page('p3', 10, 5)], 'r.pdf', ac.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(saved).toHaveLength(0);
    expect(renderPage).toHaveBeenCalledTimes(2);
  });
});
