import { findColumn, findMeasure, findTable } from '../model/load';
import type { Model } from '../model/types';
import type { Literal } from '../report/types';
import type { DaxExpr } from './ast';
import { expandedTables, sameTable, type ColFilter } from './context';
import { DATE_SETS, DATE_TOTALS } from './dates';
import type { Evaluator } from './evaluator';
import { parseDax } from './parse';

// A measure in plain words, and the parts its number is made of. The words come from the parsed formula, never from a
// guess; a part's value comes from running that part, under the filters the formula itself puts on it.

export interface ExplainStep {
  /** What the part is, in words. */
  title: string;
  /** The part as a formula. */
  dax: string;
  /** What to run for its value; absent where there is no single value (a part worked out once per row). */
  ask?: DaxExpr;
  format?: string;
  note?: string;
  children: ExplainStep[];
}

type Call = Extract<DaxExpr, { k: 'call' }>;
type Wrap = (e: DaxExpr) => DaxExpr;
type Arg = DaxExpr | null | undefined;

const MAX_STEPS = 60;
/** A part whose words are longer than this is named as a part explained further down. */
const MAX_WORDS = 160;
const ITERATORS = new Set(['SUMX', 'AVERAGEX', 'MINX', 'MAXX', 'COUNTX']);
const PRECEDENCE: Record<string, number> = {
  '||': 1, '&&': 2, '=': 4, '==': 4, '<>': 4, '<': 4, '<=': 4, '>': 4, '>=': 4, IN: 4, '&': 5, '+': 6, '-': 6, '*': 7, '/': 7, '^': 9,
};
const RESERVED = new Set(['VAR', 'RETURN', 'NOT', 'IN', 'TRUE', 'FALSE', 'ASC', 'DESC', 'DENSE', 'SKIP', 'STRING', 'INTEGER', 'DOUBLE',
  'CURRENCY', 'BOOLEAN', 'DATETIME']);
const COMPARE_WORDS: Record<string, string> = {
  '=': 'is', '==': 'is exactly', '<>': 'is not', '<': 'is less than', '<=': 'is at most', '>': 'is more than', '>=': 'is at least',
};
const TO_DATE_WORDS: Record<string, string> = { DATESYTD: 'year', DATESQTD: 'quarter', DATESMTD: 'month' };

const bracket = (n: string) => `[${n.replace(/]/g, ']]')}]`;
const tableText = (t: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t) && !RESERVED.has(t.toUpperCase()) ? t : `'${t.replace(/'/g, "''")}'`);

/** The formula of an expression. Parsing it gives the expression back. */
export function toDax(e: DaxExpr): string {
  const level = (x: DaxExpr) => (x.k === 'var' ? 0 : x.k === 'bin' ? PRECEDENCE[x.op] : x.k === 'not' ? 3 : x.k === 'neg' ? 8 : 10);
  const at = (x: DaxExpr, min: number) => (level(x) < min ? `(${toDax(x)})` : toDax(x));
  switch (e.k) {
    case 'var': return `VAR ${e.name} = ${toDax(e.value)} ${e.body.k === 'var' ? '' : 'RETURN '}${toDax(e.body)}`;
    case 'varRef': return e.name;
    case 'num': return String(e.v);
    case 'str': return `"${e.v.replace(/"/g, '""')}"`;
    case 'bool': return e.v ? 'TRUE()' : 'FALSE()';
    case 'blank': return 'BLANK()';
    case 'col': return `${tableText(e.table)}${bracket(e.name)}`;
    case 'bracket': return bracket(e.name);
    case 'tableRef': return tableText(e.name);
    case 'kw': return e.v;
    case 'call': return `${e.fn}(${e.args.map((a) => (a ? toDax(a) : '')).join(', ')})`;
    // A second minus is kept apart: two together start a comment.
    case 'neg': return `-${e.e.k === 'neg' ? `(${toDax(e.e)})` : at(e.e, 8)}`;
    case 'not': return `NOT ${at(e.e, 3)}`;
    case 'bin': return `${at(e.l, PRECEDENCE[e.op])} ${e.op} ${e.r.k === 'neg' ? `(${toDax(e.r)})` : at(e.r, PRECEDENCE[e.op] + 1)}`;
    case 'list': return `{ ${e.items.map((r) => (r.length === 1 ? toDax(r[0]) : `(${r.map(toDax).join(', ')})`)).join(', ')} }`;
  }
}

const isLiteral = (e: DaxExpr) => ['num', 'str', 'bool', 'blank'].includes(e.k) || (e.k === 'neg' && e.e.k === 'num');
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const join = (xs: string[], word = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${word} ${xs[xs.length - 1]}`);
const present = (args: (DaxExpr | null)[]) => args.filter((a): a is DaxExpr => a !== null);
/** TOTALYTD(e, dates) as the CALCULATE it stands for. */
const asCalculate = (e: Call): Call => (DATE_TOTALS[e.fn]
  ? { k: 'call', fn: 'CALCULATE', args: [e.args[0] ?? null, { k: 'call', fn: DATE_TOTALS[e.fn], args: e.args.slice(1) }] } : e);
/** a + b + c as its three parts. */
const chain = (e: DaxExpr, op: string): DaxExpr[] => (e.k === 'bin' && e.op === op ? [...chain(e.l, op), e.r] : [e]);

/** The measures a part uses, each once. */
function measuresIn(e: Arg, out: string[] = []): string[] {
  if (!e) return out;
  if (e.k === 'bracket') { if (!out.some((n) => n.toLowerCase() === e.name.toLowerCase())) out.push(e.name); }
  else if (e.k === 'call') e.args.forEach((a) => measuresIn(a, out));
  else if (e.k === 'bin') { measuresIn(e.l, out); measuresIn(e.r, out); }
  else if (e.k === 'neg' || e.k === 'not') measuresIn(e.e, out);
  else if (e.k === 'var') { measuresIn(e.value, out); measuresIn(e.body, out); }
  return out;
}

class Explainer {
  private stack: string[] = [];
  private steps = 0;

  constructor(private model: Model) {}

  /** A part inside a longer sentence: in brackets where the words could be read two ways. */
  private part(e: Arg): string {
    if (!e) return 'nothing';
    const words = this.say(e);
    if (words.length > MAX_WORDS) return 'a part shown below';
    return e.k === 'bin' || (e.k === 'call' && !['SUM', 'AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'DISTINCTCOUNT', 'COUNTROWS', 'RELATED', 'SELECTEDVALUE'].includes(e.fn))
      ? `(${words})` : words;
  }

  say(e: DaxExpr): string {
    switch (e.k) {
      case 'num': return String(e.v);
      case 'str': return `"${e.v}"`;
      case 'bool': return e.v ? 'True' : 'False';
      case 'blank': return 'blank';
      case 'col': return e.name;
      case 'bracket': return findMeasure(this.model, e.name)?.name ?? e.name;
      case 'tableRef': case 'varRef': return e.name;
      case 'kw': return e.v;
      case 'list': return toDax(e);
      case 'var': {
        const named: string[] = [];
        let last: DaxExpr = e;
        for (; last.k === 'var'; last = last.body) named.push(`${last.name} is ${this.part(last.value)}`);
        return `${this.part(last)}, where ${join(named)}`;
      }
      case 'neg': return e.e.k === 'num' ? `-${e.e.v}` : `minus ${this.part(e.e)}`;
      case 'not': return `not ${this.part(e.e)}`;
      case 'bin': return this.binary(e);
      case 'call': return this.call(e);
    }
  }

  private binary(e: Extract<DaxExpr, { k: 'bin' }>): string {
    if (COMPARE_WORDS[e.op]) return `${this.part(e.l)} ${COMPARE_WORDS[e.op]} ${this.part(e.r)}`;
    const parts = () => chain(e, e.op).map((x) => this.part(x));
    switch (e.op) {
      case '+': return parts().join(' plus ');
      case '*': return parts().join(' times ');
      case '&&': return parts().join(' and ');
      case '||': return parts().join(' or ');
      case '&': return `${parts().join(' followed by ')}, as one text`;
      case '-': return `${this.part(e.l)} minus ${this.part(e.r)}`;
      case '/': return `${this.part(e.l)} divided by ${this.part(e.r)}`;
      default: return toDax(e);
    }
  }

  private call(e: Call): string {
    const [a, b, c, d, f] = e.args;
    const p = (x: Arg) => this.part(x);
    switch (e.fn) {
      case 'SUM': return `the sum of ${p(a)}`;
      case 'AVERAGE': return `the average of ${p(a)}`;
      case 'MEDIAN': return `the middle value of ${p(a)}`;
      case 'MIN': return `the lowest ${p(a)}`;
      case 'MAX': return `the highest ${p(a)}`;
      case 'COUNT': case 'COUNTA': return `the number of rows with a ${p(a)}`;
      case 'DISTINCTCOUNT': return `the number of different values of ${p(a)}`;
      case 'COUNTROWS': return `the number of rows of ${p(a)}`;
      case 'SUMX': return `${p(b)}, worked out for each ${this.rows(a)}, then added up`;
      case 'AVERAGEX': return `${p(b)}, worked out for each ${this.rows(a)}, then averaged`;
      case 'MINX': return `the lowest ${p(b)} of any ${this.rows(a)}`;
      case 'MAXX': return `the highest ${p(b)} of any ${this.rows(a)}`;
      case 'COUNTX': return `how many times ${p(b)} has a value, going through each ${this.rows(a)}`;
      case 'RANKX': return `the rank of ${p(c ?? b)} among the ${p(b)} of each ${this.rows(a)}, `
        + `${d?.k === 'kw' && d.v === 'ASC' ? 'lowest' : 'highest'} first${f?.k === 'kw' && f.v === 'DENSE' ? ', with no gaps after a tie' : ''}`;
      case 'DIVIDE': return `${p(a)} divided by ${p(b)}, or ${c ? p(c) : 'blank'} when that is zero or blank`;
      case 'CALCULATE': case 'TOTALYTD': case 'TOTALQTD': case 'TOTALMTD': {
        const [body, ...filters] = asCalculate(e).args;
        return [p(body), ...filters.map((x) => this.filter(x))].join(', ');
      }
      case 'IF': return `${p(b)} if ${p(a)}, otherwise ${c ? p(c) : 'blank'}`;
      case 'SWITCH': {
        const rest = present(e.args).slice(1);
        const choices: string[] = [];
        for (let i = 0; i + 1 < rest.length; i += 2) {
          choices.push(`${p(rest[i + 1])} if ${a?.k === 'bool' ? `${a.v ? '' : 'not '}${p(rest[i])}` : `${p(a)} is ${p(rest[i])}`}`);
        }
        return `the first that fits: ${choices.join('; ')}; otherwise ${rest.length % 2 ? p(rest[rest.length - 1]) : 'blank'}`;
      }
      case 'AND': return `${p(a)} and ${p(b)}`;
      case 'OR': return `${p(a)} or ${p(b)}`;
      case 'ISBLANK': return `${p(a)} is blank`;
      case 'COALESCE': return `the first of ${join(present(e.args).map(p))} that isn't blank`;
      case 'SELECTEDVALUE': return `the ${p(a)} picked, or ${b ? p(b) : 'blank'} when it isn't exactly one`;
      case 'RELATED': return a?.k === 'col' ? `${a.name} from ${a.table}` : toDax(e);
      case 'ABS': return `${p(a)} without its minus sign`;
      case 'INT': return `${p(a)} rounded down to a whole number`;
      case 'ROUND': return b?.k === 'num' && b.v === 0 ? `${p(a)} rounded to a whole number` : `${p(a)} rounded to ${p(b)} decimals`;
      case 'VALUE': return `${p(a)} read as a number`;
      case 'FORMAT': return `${p(a)} written as ${p(b)}`;
      case 'DATE': return `the date with year ${p(a)}, month ${p(b)} and day ${p(c)}`;
      default: return toDax(e);
    }
  }

  /** What an iterator goes through, one at a time. */
  private rows(e: Arg): string {
    if (e?.k === 'tableRef') return `row of ${e.name}`;
    if (e?.k !== 'call') return e ? toDax(e) : 'row';
    const [a, b] = e.args;
    if (e.fn === 'VALUES' && a) return `${this.say(a)} in view`;
    if (e.fn === 'ALL') {
      return a?.k === 'tableRef' ? `row of ${a.name} whatever the filters` : `${join(present(e.args).map((x) => this.say(x)))} whatever the filters`;
    }
    if (e.fn === 'FILTER' && b) return `${this.rows(a)} where ${this.part(b)}`;
    return toDax(e);
  }

  /** A filter argument of CALCULATE. */
  private filter(e: Arg): string {
    if (!e) return '';
    if (e.k !== 'call') return `counting only where ${this.say(e)}`;
    const [a, ...rest] = e.args;
    switch (e.fn) {
      case 'KEEPFILTERS': return a ? `counting only where ${this.say(a)}, within what is already picked` : toDax(e);
      case 'ALL': case 'REMOVEFILTERS':
        return `ignoring any filter on ${a?.k === 'tableRef' ? this.wholeTable(a.name) : join(present(e.args).map((x) => this.say(x)))}`;
      case 'ALLEXCEPT':
        return a?.k === 'tableRef' ? `ignoring any filter on ${this.wholeTable(a.name)} but those on ${join(present(rest).map((x) => this.say(x)))}` : toDax(e);
    }
    return DATE_SETS.has(e.fn) ? `over ${this.days(e)}` : `counting only where ${this.say(e)}`;
  }

  /** A table, with the tables whose filters go with it. */
  private wholeTable(name: string): string {
    const t = findTable(this.model, name)?.name;
    return t ? join(expandedTables(this.model, t).map((x) => (sameTable(x, t) ? t : x))) : name;
  }

  private days(e: Arg): string {
    if (e?.k !== 'call') return 'the days in view';
    const of = this.days(e.args[0]);
    if (TO_DATE_WORDS[e.fn]) return `the days from the start of the ${TO_DATE_WORDS[e.fn]} to the last of ${of}`;
    if (e.fn === 'SAMEPERIODLASTYEAR') return `${of}, one year earlier`;
    const n = e.args[1];
    const by = n?.k === 'num' ? n.v : n?.k === 'neg' && n.e.k === 'num' ? -n.e.v : undefined;
    const unit = (e.args[2]?.k === 'tableRef' ? e.args[2].name : '').toLowerCase();
    if (by === undefined || !unit) return toDax(e);
    return `${of}, ${Math.abs(by)} ${unit}${Math.abs(by) === 1 ? '' : 's'} ${by < 0 ? 'earlier' : 'later'}`;
  }

  /** The format a part's value is shown in: its measure's or its column's own. */
  private format(e: DaxExpr): string | undefined {
    if (e.k === 'bracket') return findMeasure(this.model, e.name)?.formatString;
    if (e.k !== 'call') return undefined;
    const a = e.args[0];
    if (e.fn === 'CALCULATE' || DATE_TOTALS[e.fn]) return a ? this.format(a) : undefined;
    if (['SUM', 'AVERAGE', 'MEDIAN', 'MIN', 'MAX', 'SELECTEDVALUE'].includes(e.fn) && a?.k === 'col') return findColumn(this.model, a.table, a.name)?.formatString;
    return undefined;
  }

  step(e: DaxExpr, wrap: Wrap, prefix = ''): ExplainStep {
    this.steps++;
    const m = e.k === 'bracket' ? findMeasure(this.model, e.name) : undefined;
    const body = m && this.formulaOf(m.name);
    const words = m && body ? `${m.name}: ${this.say(body)}` : this.say(e);
    return {
      title: prefix ? `${prefix}: ${words}` : capital(words),
      dax: m && body ? `${bracket(m.name)} = ${toDax(body)}` : toDax(e),
      ask: wrap(e), format: this.format(e), children: this.children(e, wrap),
    };
  }

  formulaOf(name: string): DaxExpr | undefined {
    const m = findMeasure(this.model, name);
    try { return m && parseDax(m.expression); } catch { return undefined; }
  }

  /** A number that helps to follow a part, though the formula doesn't write it. */
  private extra(title: string, e: DaxExpr, wrap: Wrap, format?: string): ExplainStep {
    this.steps++;
    return { title, dax: toDax(e), ask: wrap(e), format, children: [] };
  }

  /** Measures used row by row: their words, and no value since each row has its own. */
  private perRow(e: Arg): ExplainStep[] {
    return measuresIn(e).flatMap((name) => {
      const body = this.formulaOf(name);
      if (!body) return [];
      this.steps++;
      return [{ title: `${name}: ${this.say(body)}`, dax: `${bracket(name)} = ${toDax(body)}`, note: 'Worked out again each time, so it has no single value here', children: [] }];
    });
  }

  private each(es: Arg[], wrap: Wrap): ExplainStep[] {
    return es.filter((x): x is DaxExpr => !!x && !isLiteral(x)).map((x) => this.step(x, wrap));
  }

  children(e: DaxExpr, wrap: Wrap): ExplainStep[] {
    if (this.steps >= MAX_STEPS) return [];
    if (e.k === 'bracket') {
      const id = e.name.toLowerCase();
      const body = this.formulaOf(e.name);
      if (!body || this.stack.includes(id)) return [];
      this.stack.push(id);
      const out = body.k === 'bracket' ? [this.step(body, wrap)] : this.children(body, wrap);
      this.stack.pop();
      return out;
    }
    if (e.k === 'neg' || e.k === 'not') return this.each([e.e], wrap);
    if (e.k === 'bin') return this.each(['+', '*', '&&', '||', '&'].includes(e.op) ? chain(e, e.op) : [e.l, e.r], wrap);
    if (e.k !== 'call') return [];
    const [a, b, c] = e.args;
    const call = (fn: string, ...args: DaxExpr[]): DaxExpr => ({ k: 'call', fn, args });
    if (e.fn === 'SUM' && a) return [this.extra('How many values were added', call('COUNT', a), wrap)];
    if (e.fn === 'AVERAGE' && a) {
      return [this.extra('Their sum', call('SUM', a), wrap, this.format(e)), this.extra('How many there are', call('COUNT', a), wrap)];
    }
    if (ITERATORS.has(e.fn) && a && b) {
      const what = this.rows(a);
      const out = [this.extra(`How many times it is worked out: once for each ${what}`, call('COUNTX', a, { k: 'num', v: 1 }), wrap)];
      if (e.fn === 'AVERAGEX') out.push(this.extra('All the results added up', call('SUMX', a, b), wrap), this.extra('How many results are not blank', call('COUNTX', a, b), wrap));
      if (e.fn === 'SUMX') out.push(this.extra('The lowest result', call('MINX', a, b), wrap), this.extra('The highest result', call('MAXX', a, b), wrap));
      return [...out, ...this.perRow(call('AND', a, b))];
    }
    if (e.fn === 'RANKX' && a && b) {
      const x = c ?? b;
      return [...(isLiteral(x) ? [] : [this.step(x, wrap)]), this.extra(`How many are compared: each ${this.rows(a)}`, call('COUNTX', a, { k: 'num', v: 1 }), wrap),
        ...this.perRow(a.k === 'call' && a.fn === 'FILTER' ? a.args[1] : null)];
    }
    if (e.fn === 'CALCULATE' || DATE_TOTALS[e.fn]) {
      const [body, ...filters] = asCalculate(e).args;
      if (!body) return [];
      if (!filters.length) return this.children(body, wrap);
      const inside: Wrap = (x) => wrap({ k: 'call', fn: 'CALCULATE', args: [x, ...filters] });
      return [
        this.extra(`${capital(this.say(body))}, without that change of filters`, body, wrap, this.format(body)),
        ...(body.k === 'bracket' ? [this.step(body, inside)] : this.children(body, inside)),
      ];
    }
    if (e.fn === 'IF' && a) {
      return [this.step(a, wrap, 'The check'), ...(b && !isLiteral(b) ? [this.step(b, wrap, 'If the check is true')] : []), ...(c && !isLiteral(c) ? [this.step(c, wrap, 'If it is false')] : [])];
    }
    if (e.fn === 'SWITCH') {
      const [first, ...rest] = present(e.args);
      const out = first && !isLiteral(first) ? [this.step(first, wrap, 'The value looked up')] : [];
      rest.forEach((x, i) => {
        if (isLiteral(x)) return;
        const last = rest.length % 2 === 1 && i === rest.length - 1;
        const n = Math.floor(i / 2) + 1;
        out.push(this.step(x, wrap, last ? 'Otherwise' : i % 2 ? `Result ${n}` : `Choice ${n}`));
      });
      return out;
    }
    if (['DIVIDE', 'COALESCE', 'AND', 'OR', 'ISBLANK', 'ABS', 'INT', 'ROUND', 'VALUE', 'FORMAT', 'DATE'].includes(e.fn)) return this.each(e.args, wrap);
    if (e.fn === 'SELECTEDVALUE' && a) return [this.extra(`How many different values of ${this.say(a)} are in view`, call('DISTINCTCOUNT', a), wrap), ...this.each([b], wrap)];
    return [];
  }

  get full(): boolean { return this.steps >= MAX_STEPS; }
}

export interface Explanation {
  /** The whole formula in words. */
  words: string;
  step: ExplainStep;
  /** The formula has more parts than are listed. */
  cut: boolean;
}

/** A measure explained, or undefined when it isn't there or its formula can't be read. */
export function explainMeasure(model: Model, name: string): Explanation | undefined {
  const x = new Explainer(model);
  const body = x.formulaOf(name);
  if (!body) return undefined;
  const step = x.step({ k: 'bracket', name }, (e) => e);
  return { words: `${capital(x.say(body))}.`, step, cut: x.full };
}

export type StepValue = { value: Literal } | { reason: string };

/** The value of each part under the filters, worked out by running it; a part that can't be run says why. */
export async function stepValues(evaluator: Evaluator, root: ExplainStep, filters: ColFilter[]): Promise<Map<ExplainStep, StepValue>> {
  const asked: ExplainStep[] = [];
  const visit = (s: ExplainStep) => { if (s.ask) asked.push(s); s.children.forEach(visit); };
  visit(root);
  // The 1 keeps the row when every part is blank.
  const run = async (steps: ExplainStep[]) => evaluator.evaluate({
    groupBy: [], filters, measureFilters: [], orderBy: [],
    measures: [{ key: 'one', expr: { k: 'num', v: 1 } }, ...steps.map((s, i) => ({ key: `s${i}`, expr: s.ask! }))],
  });
  const out = new Map<ExplainStep, StepValue>();
  try {
    const all = await run(asked);
    if (!('unsupported' in all)) {
      asked.forEach((s, i) => out.set(s, { value: (all.rows[0]?.[`s${i}`] ?? null) as Literal }));
      return out;
    }
  } catch { /* one part failed: each is run by itself below */ }
  for (const s of asked) {
    try {
      const r = await run([s]);
      out.set(s, 'unsupported' in r ? { reason: r.reason } : { value: (r.rows[0]?.s0 ?? null) as Literal });
    } catch (e) {
      out.set(s, { reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
