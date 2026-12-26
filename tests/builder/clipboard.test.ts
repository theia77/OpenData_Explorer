import { expect, test } from 'vitest';
import { duplicatePage, paintFormat, pasteVisual } from '../../src/builder/clipboard';
import { formatOf, setFormat } from '../../src/builder/format';
import { setPaint } from '../../src/builder/conditional';
import { importTheme, themeFile } from '../../src/builder/themeFile';
import { addField, addFilter, addPage, addVisual, newBuiltReport, setTitle, titleState } from '../../src/builder/report';
import type { Model } from '../../src/model/types';
import type { Report } from '../../src/report/types';
import { outspaceColor, pageBackground } from '../../src/ui/theme';

const model = { tables: [{ name: 't', measures: [], columns: [{ table: 't', name: 'k', dataType: 'string' }, { table: 't', name: 'n', dataType: 'int64' }] }], relationships: [] } as unknown as Model;
const start = () => {
  const a = addVisual(newBuiltReport(), 'page1', 'clusteredColumnChart', { x: 10, y: 10 });
  const r = addField(a.report, a.visual, 'Category', { kind: 'column', table: 't', name: 'k' }, model);
  return { r: addFilter(r, { visual: a.visual }, { kind: 'column', table: 't', name: 'k' }, model).report, v: a.visual };
};
const find = (r: Report, name: string) => r.pages.flatMap((p) => p.visuals).find((v) => v.name === name)!;

test('aPastedVisualHasItsOwnNameFilterAndPlace', () => {
  const { r, v } = start();
  const one = pasteVisual(r, 'page1', find(r, v));
  const two = pasteVisual(one.report, 'page1', find(r, v));
  const [a, b, c] = [v, one.visual, two.visual].map((n) => find(two.report, n));
  expect(new Set([a.name, b.name, c.name]).size).toBe(3);
  expect([b.x, b.y, c.x, c.y]).toEqual([30, 30, 50, 50]);
  expect(new Set([a, b, c].map((x) => x.filters[0].name)).size).toBe(3);
  expect(two.report.lastFilterNumber).toBe(3);
  const other = addPage(r);
  expect(find(pasteVisual(other.report, other.page, find(r, v)).report, 'v2')).toMatchObject({ x: 10, y: 10 });
});

test('duplicatePageStandsAlone', () => {
  const { r, v } = start();
  const d = duplicatePage(r, 'page1');
  expect(d.report.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Page 1 copy']);
  const copy = d.report.pages[1].visuals[0];
  expect(copy.name).not.toBe(v);
  expect(copy.filters[0].name).not.toBe(find(r, v).filters[0].name);
  expect(duplicatePage(d.report, 'page1').report.pages.map((p) => p.displayName)).toEqual(['Page 1', 'Page 1 copy 2', 'Page 1 copy']);
});

test('formatPainterCopiesTheLookNotTheContent', () => {
  let { r, v } = start();
  const b = addVisual(r, 'page1', 'clusteredColumnChart');
  const card = addVisual(b.report, 'page1', 'card');
  r = setTitle(setTitle(card.report, v, { text: 'Mine' }), b.visual, { text: 'Yours' });
  r = setFormat(setFormat(setFormat(r, v, 'title', 'fontSize', 20), v, 'legend', 'position', 'Bottom'), v, 'background', 'color', '#123456');
  r = setPaint(r, b.visual, 'fill', { paint: { kind: 'scale', min: { color: '#ffffff' }, max: { color: '#000000' } }, by: { kind: 'aggregation', table: 't', name: 'n', fn: 'sum' } });
  const rules = (o: unknown) => (o as { selector?: unknown }[]).filter((e) => e.selector);
  const rule = rules(find(r, b.visual).objects.dataPoint);
  expect(rule).toHaveLength(1);
  const same = find(paintFormat(r, find(r, v), b.visual), b.visual);
  expect(titleState(same).text).toBe('Yours');
  expect([formatOf(same, 'title', 'fontSize'), formatOf(same, 'legend', 'position'), formatOf(same, 'background', 'color')]).toEqual([20, 'Bottom', '#123456']);
  expect(rules(same.objects.dataPoint)).toEqual(rule);
  const other = find(paintFormat(r, find(r, v), card.visual), card.visual);
  expect(formatOf(other, 'background', 'color')).toBe('#123456');
  expect(other.objects.legend).toBeUndefined();
});

test('aThemeFileComesBackTheSame', () => {
  const r = importTheme(newBuiltReport(), JSON.stringify({
    name: 'Mine', dataColors: ['#abc', '#112233'], background: '#202020', foreground: '#FAFAFA',
    visualStyles: { page: { '*': { outspace: [{ color: { solid: { color: '#0a0a0a' } } }] } } },
  }), 'x.json');
  expect(r.name).toBe('Mine');
  expect(r.report.theme.dataColors).toEqual(['#AABBCC', '#112233']);
  expect([pageBackground(r.report.theme), outspaceColor(r.report.theme)]).toEqual(['#202020', '#0A0A0A']);
  const again = importTheme(newBuiltReport(), themeFile(r.report.theme), 'y.json');
  expect(again.report.theme).toEqual(r.report.theme);
  expect(importTheme(newBuiltReport(), JSON.stringify({ dataColors: ['#112233'], textClasses: {} }), 'Plain.json')).toMatchObject({ name: 'Plain', note: expect.stringContaining('fonts') });
  expect(() => importTheme(newBuiltReport(), 'hello', 'x.json')).toThrow("isn't JSON");
  expect(() => importTheme(newBuiltReport(), '{"dataColors":["red"]}', 'x.json')).toThrow('data colour 1');
  expect(() => importTheme(newBuiltReport(), '[]', 'x.json')).toThrow('no dataColors');
});
