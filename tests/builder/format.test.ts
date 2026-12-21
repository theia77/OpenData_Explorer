import { describe, expect, test } from 'vitest';
import {
  formatOf, seriesColorOf, setFormat, setPageSize, setSeriesColor, setTheme, setThemeColor, setWallpaper, setPageBackground,
  THEME_PRESETS,
} from '../../src/builder/format';
import { addVisual, BUILT_THEME, setColor, colorOf } from '../../src/builder/report';
import type { Report, Visual } from '../../src/report/types';
import { outspaceColor, pageBackground } from '../../src/ui/theme';

const base: Report = {
  pages: [{ name: 'p1', displayName: 'Page 1', width: 1280, height: 720, visuals: [], filters: [] }],
  filters: [], theme: BUILT_THEME,
};
const made = (type: 'clusteredColumnChart' | 'card' = 'clusteredColumnChart', r = base) => addVisual(r, 'p1', type);
const visual = (r: Report, name: string): Visual => r.pages[0].visuals.find((v) => v.name === name)!;
const dark = THEME_PRESETS.find((t) => t.id === 'night')!;

describe('setFormat', () => {
  test('stores a setting the visual reads back, and null removes it', () => {
    const { report, visual: v } = made();
    const set = setFormat(report, v, 'legend', 'position', 'Bottom');
    expect(formatOf(visual(set, v), 'legend', 'position')).toBe('Bottom');
    expect(formatOf(visual(setFormat(set, v, 'legend', 'position', null), v), 'legend', 'position')).toBeUndefined();
  });

  test('refuses what the visual does not take, and values out of range', () => {
    const { report, visual: v } = made('card');
    expect(() => setFormat(report, v, 'legend', 'show', false)).toThrow('card');
    expect(() => setFormat(report, v, 'title', 'fontSize', 400)).toThrow('between');
    expect(() => setFormat(report, v, 'background', 'color', 'red')).toThrow('colour');
  });
});

test('a series takes its own colour without disturbing the single colour', () => {
  const { report, visual: v } = made();
  const key = { table: 't', column: 'region', value: "O'Hare" };
  let r = setSeriesColor(report, v, key, '#112233');
  r = setColor(r, v, '#445566');
  expect(seriesColorOf(visual(r, v).objects, key)).toBe('#112233');
  expect(seriesColorOf(visual(r, v).objects, { ...key, value: 'DUN' })).toBeUndefined();
  expect(colorOf(visual(r, v))).toBe('#445566');
  expect(seriesColorOf(visual(setSeriesColor(r, v, key, null), v).objects, key)).toBeUndefined();
});

describe('themes', () => {
  test('a theme recolours default cards and leaves colours the user chose', () => {
    const a = made();
    const b = made('card', a.report);
    const chosen = setFormat(b.report, b.visual, 'background', 'color', '#FFEECC');
    const r = setTheme(chosen, dark);
    expect(pageBackground(r.theme)).toBe(dark.background);
    expect(formatOf(visual(r, a.visual), 'background', 'color')).toBe(dark.card);
    expect(formatOf(visual(r, a.visual), 'title', 'fontColor')).toBe(dark.foreground);
    expect(formatOf(visual(r, b.visual), 'background', 'color')).toBe('#FFEECC');
  });

  test('a visual added afterwards matches the theme', () => {
    const { report, visual: v } = made('card', setTheme(base, dark));
    expect(formatOf(visual(report, v), 'background', 'color')).toBe(dark.card);
    expect(formatOf(visual(report, v), 'title', 'fontColor')).toBe(dark.foreground);
  });

  test('palette colours, page background and wallpaper can be set on their own', () => {
    let r = setThemeColor(base, 1, '#010203');
    r = setWallpaper(setPageBackground(r, '#FAFAFA'), '#000000');
    expect([r.theme.dataColors[1], pageBackground(r.theme), outspaceColor(r.theme)]).toEqual(['#010203', '#FAFAFA', '#000000']);
  });
});

test('page size keeps visuals on the page', () => {
  const { report } = made();
  const r = setPageSize(report, 'p1', 400, 300);
  const [v] = r.pages[0].visuals;
  expect([r.pages[0].width, r.pages[0].height]).toEqual([400, 300]);
  expect(v.x + v.width).toBeLessThanOrEqual(400);
  expect(v.y + v.height).toBeLessThanOrEqual(300);
  expect(() => setPageSize(report, 'p1', 10, 10)).toThrow('between');
});
