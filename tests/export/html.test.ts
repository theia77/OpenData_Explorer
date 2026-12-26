// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ toPng: vi.fn(async () => 'data:image/png;base64,AAAA') }));
vi.mock('html-to-image', () => ({ toPng: h.toPng, toSvg: vi.fn() }));

import { exportReportHtml } from '../../src/export/export';
import { snapshotHtml, type SnapshotPage } from '../../src/export/html';
import type { Page } from '../../src/report/types';

const shot = (name: string, contents: string[] = []): SnapshotPage => ({ name, width: 1280, height: 720, image: 'data:image/png;base64,AAAA', contents });
const DAY = new Date(2026, 11, 27);
/** Loads the file as a browser would, its script included. */
function open(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.head.innerHTML = doc.head.innerHTML;
  document.body.className = '';
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  new Function(doc.querySelector('script')!.textContent!)();
}
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });
const shown = () => [...document.querySelectorAll('section')].filter((s) => !s.hidden).map((s) => s.id);
const tabs = () => [...document.querySelectorAll<HTMLElement>('[role=tab]')];

test('eachPageIsATabAndOneShowsAtATime', () => {
  open(snapshotHtml('Shop', DAY, [shot('Overview', ['Card: Total', 'Line chart: Sales']), shot('Cities'), shot('Notes')]));
  expect(tabs().map((t) => t.textContent)).toEqual(['Overview', 'Cities', 'Notes']);
  expect(shown()).toEqual(['page-1']);
  tabs()[1].click();
  expect(shown()).toEqual(['page-2']);
  tabs()[1].focus();
  tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  expect(shown()).toEqual(['page-3']);
  expect(document.activeElement).toBe(tabs()[2]);
  expect(document.querySelector('img')!.alt).toBe('Overview. On this page: Card: Total; Line chart: Sales.');
  expect(document.body.textContent).toContain('27 December 2026');
});

test('onePageHasNoTabs', () => {
  open(snapshotHtml('Shop', DAY, [shot('Overview')]));
  expect(tabs()).toEqual([]);
  expect(shown()).toEqual(['page-1']);
});

test('namesCantBecomeCodeAndNothingIsLoaded', () => {
  const html = snapshotHtml('</title><script>alert(1)</script>', DAY, [shot('"><img src=x onerror=alert(1)>', ['<b>"x"</b>']), shot('B')]);
  expect(html).not.toContain('<script>alert');
  expect(html).not.toContain('<img src=x');
  expect(html).not.toMatch(/https?:/);
  open(html);
  expect(document.querySelectorAll('img')).toHaveLength(2);
  expect(tabs()[0].textContent).toBe('"><img src=x onerror=alert(1)>');
  expect(document.querySelector('meta[http-equiv]')!.getAttribute('content')).toContain("default-src 'none'");
});

test('theFileIsWrittenOnceEveryPageIsDrawnAndNotWhenCancelled', async () => {
  const blobs: Blob[] = [];
  Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:x'; }, revokeObjectURL: () => {} });
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  const pages = ['a', 'b'].map((n) => ({ name: n, displayName: `Page ${n}`, width: 100, height: 50, visuals: [], filters: [] }) as unknown as Page);
  await exportReportHtml(async () => document.createElement('div'), pages, 'Shop', () => [], 'Shop.html');
  expect(names).toEqual(['Shop.html']);
  expect(blobs[0].type).toContain('text/html');
  expect(blobs[0].size).toBeGreaterThan(1000);
  const ac = new AbortController();
  const run = exportReportHtml(() => new Promise(() => {}), pages, 'Shop', () => [], 'Shop.html', ac.signal);
  ac.abort();
  await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  expect(names).toHaveLength(1);
});
