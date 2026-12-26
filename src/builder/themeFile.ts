import type { Report, Theme } from '../report/types';
import { mix } from './conditional';
import { frameColours, setPageBackground, setTheme, setWallpaper } from './format';
import { BuilderError } from './report';

// Theme files in Power BI's own JSON format, so a theme can go from one report to another, or to Power BI and back.

type Json = any; // theme JSON is schema-less

const solidOf = (list: Json): unknown => list?.[0]?.color?.solid?.color ?? list?.[0]?.color;
const solid = (color: string) => [{ color: { solid: { color } } }];

/** A colour as #RRGGBB, or undefined. */
function hex(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  return /^#[0-9a-f]{3}$/i.test(s) ? `#${[...s.slice(1)].map((c) => c + c).join('')}`.toUpperCase() : undefined;
}

/** The report's colours as a theme file. */
export function themeFile(theme: Theme): string {
  const raw = (theme.raw ?? {}) as Json;
  const { card, border } = frameColours(theme);
  const page = raw.visualStyles?.page?.['*'] ?? {};
  return JSON.stringify({
    name: raw.name ?? 'OpenData Explorer', dataColors: theme.dataColors, background: card, foreground: theme.foreground,
    visualStyles: {
      '*': { '*': { background: solid(card), border: solid(border) } },
      page: { '*': { ...page, background: solid(hex(solidOf(page.background)) ?? theme.background) } },
    },
  }, null, 2);
}

/** Applies a theme file's colours. `note` says what in it was not used. */
export function importTheme(r: Report, text: string, fileName: string): { report: Report; name: string; note?: string } {
  let t: Json;
  try {
    t = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new BuilderError(`${fileName} is not a theme file: it isn't JSON`);
  }
  if (!Array.isArray(t?.dataColors) || t.dataColors.length === 0) throw new BuilderError(`${fileName} is not a theme file: it has no dataColors list`);
  const colour = (v: unknown, what: string): string | undefined => {
    if (v === undefined || v === null) return undefined;
    const c = hex(v);
    if (!c) throw new BuilderError(`${fileName}: ${what} is ${JSON.stringify(v)}, not a colour like #117865`);
    return c;
  };
  const dataColors = (t.dataColors as unknown[]).map((c, i) => colour(c, `data colour ${i + 1}`) ?? '#8A8886');
  const all = t.visualStyles?.['*']?.['*'];
  const page = t.visualStyles?.page?.['*'];
  const background = colour(t.background ?? t.secondaryBackground, 'background');
  const foreground = colour(t.foreground ?? t.firstLevelElements, 'foreground') ?? '#252423';
  // Styles can hold theme references instead of colours: those fall back to the theme's own.
  const card = hex(solidOf(all?.background)) ?? background ?? '#FFFFFF';
  const canvas = hex(solidOf(page?.background)) ?? background ?? '#FFFFFF';
  const border = hex(solidOf(all?.border)) ?? mix(card, foreground, 0.15);
  const name = typeof t.name === 'string' && t.name.trim() ? t.name.trim() : fileName.replace(/\.json$/i, '');
  let report = setTheme(r, { id: 'file', name, dataColors, background: canvas, foreground, card, border });
  report = setPageBackground(report, canvas);
  const outspace = hex(solidOf(page?.outspace));
  if (outspace) report = setWallpaper(report, outspace);
  const styles = Object.keys(t.visualStyles ?? {}).some((k) => k !== '*' && k !== 'page') || t.textClasses !== undefined;
  return { report, name, ...(styles ? { note: 'Its colours are used; its fonts and its styles for single visual types are not.' } : {}) };
}
