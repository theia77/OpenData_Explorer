import type { Literal } from '../report/types';

/** 'lakh': Indian digit groups, and big numbers shortened to lakh and crore. */
export type Grouping = 'international' | 'indian' | 'lakh';
export type DisplayUnit = 'none' | 'auto' | 'K' | 'M' | 'bn' | 'T' | 'lakh' | 'crore';

/** 'en-IN' defaults to Indian digit grouping. */
export function defaultGrouping(lang: string): Grouping {
  return /-IN$/i.test(lang) ? 'indian' : 'international';
}

/** labelDisplayUnits literal -> unit. undefined means Power BI's default (auto). Unknown codes throw. */
export function displayUnitFromPbi(code: number | undefined): DisplayUnit {
  switch (code) {
    case undefined:
    case 0:
      return 'auto';
    case 1:
      return 'none';
    case 1000:
      return 'K';
    case 1000000:
      return 'M';
    case 1e9:
      return 'bn';
    case 1e12:
      return 'T';
    default:
      throw new Error(`Unsupported display unit code: ${code}`);
  }
}

/** Round |x| half away from zero to `d` decimals using the shortest decimal repr (so 1.005 -> 1.01). */
function fixedHalfUp(abs: number, d: number): { int: string; frac: string } {
  const [m, e] = abs.toExponential().split('e');
  let s = m.replace('.', '');
  let point = Number(e) + 1;
  if (point <= 0) {
    s = '0'.repeat(1 - point) + s;
    point = 1;
  }
  if (point > s.length) s += '0'.repeat(point - s.length);
  const keep = point + d;
  let up = false;
  if (s.length > keep) {
    up = s[keep] >= '5';
    s = s.slice(0, keep);
  } else {
    s += '0'.repeat(keep - s.length);
  }
  const digits = (BigInt(s) + (up ? 1n : 0n)).toString().padStart(d + 1, '0');
  const int = digits.slice(0, digits.length - d);
  const frac = digits.slice(digits.length - d);
  return { int, frac };
}

function groupInt(int: string, grouping: Grouping): string {
  if (int.length <= 3) return int;
  if (grouping === 'international') return int.replace(/\B(?=(\d{3})+$)/g, ',');
  const head = int.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${head},${int.slice(-3)}`;
}

type Seg = { lit: string } | { num: string };
interface Section {
  segs: Seg[];
  percents: number;
  general?: boolean;
}

function splitSections(fmt: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < fmt.length; i++) {
    const c = fmt[i];
    if (c === '"') {
      const j = fmt.indexOf('"', i + 1);
      const end = j < 0 ? fmt.length : j;
      cur += fmt.slice(i, end + 1);
      i = end;
    } else if (c === '\\') {
      cur += fmt.slice(i, i + 2);
      i++;
    } else if (c === ';') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.slice(0, 3);
}

/** A total without a format of its own, with thousands separators (see Model.groupTotals). */
export const GROUPED = '[g]';
/** Ends a date format: a time of day, where a value has one, is shown after the date. */
export const DATE_ANY_TIME = '[t]';
/** A currency symbol in brackets before a plain number format: the symbol stays when the number is shortened. */
const CURRENCY_FORMAT = /^\[\$([^\]]+)\]([0#,.]+)$/;

function unsupported(reason: string): never {
  throw new Error(`Unsupported number format: ${reason}`);
}

function parseSection(src: string): Section {
  if (src.trim().toLowerCase() === 'general') return { segs: [], percents: 0, general: true };
  const segs: Seg[] = [];
  let percents = 0;
  let numSegs = 0;
  const addLit = (t: string) => {
    const last = segs[segs.length - 1];
    if (last && 'lit' in last) last.lit += t;
    else segs.push({ lit: t });
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"') {
      const j = src.indexOf('"', i + 1);
      const end = j < 0 ? src.length : j;
      addLit(src.slice(i + 1, end));
      i = end;
    } else if (c === '[' && src[i + 1] === '$' && src.indexOf(']', i) > i + 2) {
      const end = src.indexOf(']', i);
      addLit(src.slice(i + 2, end));
      i = end;
    } else if (c === '\\') {
      if (i + 1 < src.length) addLit(src[i + 1]);
      i++;
    } else if (c === '%') {
      percents++;
      addLit('%');
    } else if ('0#,.'.includes(c)) {
      const last = segs[segs.length - 1];
      if (last && 'num' in last) last.num += c;
      else {
        if (++numSegs > 1) unsupported('more than one numeric segment');
        segs.push({ num: c });
      }
    } else {
      if ((c === 'e' || c === 'E') && (src[i + 1] === '+' || src[i + 1] === '-')) unsupported('scientific notation');
      if (c === '\u2030') unsupported('per mille');
      if (c === '[') unsupported('colour or condition brackets');
      if (/[dmyhs/:]/i.test(c)) unsupported('date/time token in a number format');
      addLit(c);
    }
  }
  return { segs, percents };
}

/** Shift a number by 10^k exactly, via its shortest decimal exponent form (no float multiply error). */
function shift10(x: number, k: number): number {
  if (x === 0 || k === 0) return x;
  const [m, e] = x.toExponential().split('e');
  return Number(`${m}e${Number(e) + k}`);
}

/** Formats |v| with a parsed section. Returns the text and whether the rounded magnitude is zero. */
function renderSection(sec: Section, abs: number, grouping: Grouping): { text: string; isZero: boolean } {
  if (sec.general) return { text: generalNumber(abs), isZero: abs === 0 };
  const numSeg = sec.segs.find((s): s is { num: string } => 'num' in s);
  let numText = '';
  let isZero = abs === 0;
  if (numSeg) {
    // Commas right after the last digit placeholder (or right before '.') each divide by 1000
    // and are not grouping markers; commas between digit placeholders are grouping.
    let pat = numSeg.num;
    let thousands = /,*$/.exec(pat)![0].length;
    pat = pat.slice(0, pat.length - thousands);
    let [intPat, fracPat] = pat.split('.');
    if (fracPat !== undefined) {
      const before = /,*$/.exec(intPat)![0].length;
      thousands += before;
      intPat = intPat.slice(0, intPat.length - before);
    }
    fracPat ??= '';
    const hasDot = pat.includes('.');
    const scaled = shift10(abs, 2 * sec.percents - 3 * thousands);
    const decimals = (fracPat.match(/[0#]/g) ?? []).length;
    const minFrac = (fracPat.match(/0/g) ?? []).length;
    const minInt = (intPat.match(/0/g) ?? []).length;
    const useGrouping = /[0#]/.test(intPat) && intPat.includes(',');
    const r = fixedHalfUp(scaled, decimals);
    isZero = /^0*$/.test(r.int + r.frac);
    let frac = r.frac;
    while (frac.length > minFrac && frac.endsWith('0')) frac = frac.slice(0, -1);
    let int = r.int.replace(/^0+(?=\d)/, '');
    if (int.length < minInt) int = int.padStart(minInt, '0');
    if (minInt === 0 && /^0+$/.test(int)) int = '';
    if (useGrouping) int = groupInt(int, grouping);
    numText = int + (hasDot && frac.length > 0 ? '.' + frac : '');
  }
  let numDone = false;
  const text = sec.segs
    .map((s) => {
      if ('lit' in s) return s.lit;
      if (numDone) return '';
      numDone = true;
      return numText;
    })
    .join('');
  return { text, isZero };
}

function generalNumber(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toPrecision(15)));
}

function formatNumber(v: number, formatString: string | undefined, grouping: Grouping): string {
  // Infinity/NaN use the invariant .NET strings, as Power BI shows them.
  if (Number.isNaN(v)) return 'NaN';
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
  if (formatString === undefined || formatString === '') return generalNumber(v);
  if (formatString === GROUPED) {
    const m = /^(-?)(\d+)(\.\d+)?$/.exec(generalNumber(tidyDecimal(v)));
    return m ? `${m[1]}${groupInt(m[2], grouping)}${m[3] ?? ''}` : generalNumber(v);
  }
  const sections = splitSections(formatString).map(parseSection);
  const neg = v < 0;
  const abs = Math.abs(v);
  if (sections.length === 1) {
    // One section: '-' prefix. A negative that rounds to zero keeps the sign
    // (.NET Core 3.0+ behaviour; the .NET docs only specify this case for 2+ sections).
    const r = renderSection(sections[0], abs, grouping);
    return (neg ? '-' : '') + r.text;
  }
  if (v === 0) return renderSection(sections.length === 3 ? sections[2] : sections[0], 0, grouping).text;
  if (!neg) {
    const r = renderSection(sections[0], abs, grouping);
    if (r.isZero && sections.length === 3) return renderSection(sections[2], 0, grouping).text;
    return r.text;
  }
  const r = renderSection(sections[1], abs, grouping);
  if (r.isZero) {
    // Per the .NET docs, a negative that rounds to zero is formatted by the first section
    // (two sections) or the zero section (three sections).
    return renderSection(sections.length === 3 ? sections[2] : sections[0], 0, grouping).text;
  }
  return r.text;
}

/**
 * A decimal with no format of its own, shortened for display: two decimals from 1 upwards (which drops the float noise
 * of sums), four significant digits below 1 so a small value never shows as 0. The data itself is not rounded.
 */
export function tidyDecimal(v: number): number {
  if (!Number.isFinite(v) || Number.isInteger(v)) return v;
  return Number(Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(4));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ISO_DATE_VALUE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})(:\d{2})(?:\.\d+)?)?$/;
/** Date tokens, quoted text and separators; a format with anything else (times, named formats) is not handled here. */
const DATE_TOKEN = /yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|"[^"]*"|\\.|\[t\]|[\s\-/.,]/gy;

/** The date formats Power BI has names for, as it writes them in English. */
const NAMED_DATES: Record<string, string> = { 'long date': 'dddd, mmmm d, yyyy', 'short date': 'm/d/yyyy' };

/**
 * A date value (ISO text, as the engine returns it) in a Power BI date format such as `mmm yyyy` or `dd/mm/yyyy`, in
 * English; undefined when the value is not a date or the format has parts other than days, months and years.
 */
export function formatDateText(v: string, format: string): string | undefined {
  const formatString = NAMED_DATES[format.toLowerCase()] ?? format;
  const d = ISO_DATE_VALUE.exec(v);
  if (!d || formatString === '') return undefined;
  const [y, mo, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const weekday = new Date(Date.UTC(y, mo - 1, day)).getUTCDay();
  const pad = (n: number) => String(n).padStart(2, '0');
  let out = '';
  DATE_TOKEN.lastIndex = 0;
  while (DATE_TOKEN.lastIndex < formatString.length) {
    const at = DATE_TOKEN.lastIndex;
    const m = DATE_TOKEN.exec(formatString);
    if (!m || m.index !== at) return undefined;
    const t = m[0];
    switch (t) {
      case 'yyyy': out += String(y).padStart(4, '0'); break;
      case 'yy': out += pad(y % 100); break;
      case 'mmmm': out += MONTHS[mo - 1]; break;
      case 'mmm': out += MONTHS[mo - 1].slice(0, 3); break;
      case 'mm': out += pad(mo); break;
      case 'm': out += String(mo); break;
      case 'dddd': out += DAYS[weekday]; break;
      case 'ddd': out += DAYS[weekday].slice(0, 3); break;
      case 'dd': out += pad(day); break;
      case 'd': out += String(day); break;
      case DATE_ANY_TIME: if (d[4] && d[4] + d[5] !== '00:00:00') out += ` ${d[4]}${d[5] === ':00' ? '' : d[5]}`; break;
      default: out += t.startsWith('"') ? t.slice(1, -1) : t.startsWith('\\') ? t.slice(1) : t;
    }
  }
  return out;
}

export function formatValue(v: Literal, formatString: string | undefined, grouping: Grouping): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'string') return (formatString !== undefined && formatDateText(v, formatString)) || v;
  return formatNumber(v, formatString, grouping);
}

const UNIT: Record<Exclude<DisplayUnit, 'none' | 'auto'>, { div: number; suffix: string }> = {
  K: { div: 1e3, suffix: 'K' },
  M: { div: 1e6, suffix: 'M' },
  bn: { div: 1e9, suffix: 'bn' },
  T: { div: 1e12, suffix: 'T' },
  lakh: { div: 1e5, suffix: 'L' },
  crore: { div: 1e7, suffix: 'Cr' },
};

function autoUnit(scaleMax: number, grouping: Grouping): DisplayUnit {
  const m = Math.abs(scaleMax);
  if (grouping === 'lakh' && m >= 1e5) return m >= 1e7 ? 'crore' : 'lakh';
  if (m >= 1e12) return 'T';
  if (m >= 1e9) return 'bn';
  if (m >= 1e6) return 'M';
  if (m >= 1e3) return 'K';
  return 'none';
}

/** A number format with nothing but digit placeholders, grouping, decimal point, sign and section separators. */
const PLAIN_NUMBER_FORMAT = /^[0#,.;\-\s]*$/;

type Around = [before: string, after: string];

/** What a currency format writes around a number above, below and at zero; undefined for any other format. */
function aroundNumber(formatString: string): { plus: Around; minus: Around; zero: Around } | undefined {
  if (PLAIN_NUMBER_FORMAT.test(formatString)) return undefined;
  const parts: Around[] = [];
  for (const { segs, percents, general } of splitSections(formatString).map(parseSection)) {
    const at = segs.findIndex((s) => 'num' in s);
    const words = segs.map((s) => ('lit' in s ? s.lit : ''));
    const [before, after] = [words.slice(0, at).join(''), words.slice(at + 1).join('')];
    if (at < 0 || percents || general || !['', ')'].includes(after)) return undefined;
    parts.push([before, after]);
  }
  const [plus, minus = [`-${plus[0]}`, plus[1]] as Around, zero = plus] = parts;
  return { plus, minus, zero };
}

/**
 * Display-unit formatting. Text before the number, such as a currency symbol, and brackets around it stay; how Power BI
 * combines a unit with a percent or with words after the number is not verified, so that throws (Unsupported). `scaleMax` is used by its absolute value;
 * a zero/NaN scaleMax resolves 'auto' to none. Unit text uses `decimals` (default 1) and the grouping
 * style; 'none' uses formatString.
 */
export function formatWithUnits(
  v: number | null,
  formatString: string | undefined,
  unit: DisplayUnit,
  decimals: number | undefined,
  grouping: Grouping,
  scaleMax: number,
): string {
  if (v === null) return '';
  const u: DisplayUnit = unit === 'auto' ? autoUnit(scaleMax, grouping) : unit;
  if (u === 'none' || u === 'auto') return formatNumber(formatString ? v : tidyDecimal(v), formatString, grouping);
  const symbol = CURRENCY_FORMAT.exec(formatString ?? '')?.[1] ?? '';
  const around = symbol === '' && formatString && formatString !== GROUPED ? aroundNumber(formatString) : undefined;
  if (symbol === '' && !around && formatString !== undefined && formatString !== GROUPED && formatString.trim().toLowerCase() !== 'general' && !PLAIN_NUMBER_FORMAT.test(formatString)) {
    unsupported(`display units with the literal text, currency or percent of "${formatString}"`);
  }
  if (!Number.isFinite(v)) return formatNumber(v, undefined, grouping);
  const { div, suffix } = UNIT[u];
  const d = decimals ?? 1;
  const r = fixedHalfUp(Math.abs(v / div), d);
  const isZero = /^0*$/.test(r.int + r.frac);
  if (around) {
    const [before, after] = isZero ? around.zero : v < 0 ? around.minus : around.plus;
    return `${before}${groupInt(r.int, grouping)}${d > 0 ? '.' + r.frac : ''}${suffix}${after}`;
  }
  const sign = v < 0 && !isZero ? '-' : '';
  return `${sign}${symbol}${groupInt(r.int, grouping)}${d > 0 ? '.' + r.frac : ''}${suffix}`;
}
