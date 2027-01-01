import type { DaxBinOp, DaxExpr } from './ast';

export class DaxSyntaxError extends Error {
  constructor(message: string, public pos: number) {
    super(message);
    this.name = 'DaxSyntaxError';
  }
}

type Tok =
  | { t: 'num'; v: number; pos: number }
  | { t: 'str'; v: string; pos: number }
  | { t: 'word'; v: string; pos: number }
  | { t: 'quoted'; v: string; pos: number }
  | { t: 'bracket'; v: string; pos: number; end: number }
  | { t: 'op'; v: string; pos: number }
  | { t: 'eof'; pos: number };

const KEYWORDS = new Set([
  'ASC', 'DESC', 'DENSE', 'SKIP',
  'STRING', 'INTEGER', 'DOUBLE', 'CURRENCY', 'BOOLEAN', 'DATETIME',
]);

const isWordStart = (c: string) => /[\p{L}_]/u.test(c);
const isWordPart = (c: string) => /[\p{L}\p{N}_.]/u.test(c);
const isDigit = (c: string) => c >= '0' && c <= '9';

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    // As in DAX, `--` starts a line comment anywhere, so `1--1` is just `1`.
    if (s.startsWith('//', i) || s.startsWith('--', i)) {
      while (i < s.length && s[i] !== '\n') i++;
      continue;
    }
    if (s.startsWith('/*', i)) {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) throw new DaxSyntaxError('Unterminated comment', i);
      i = end + 2;
      continue;
    }
    const pos = i;
    if (c === '"' || c === "'" || c === '[') {
      const close = c === '[' ? ']' : c;
      let v = '';
      i++;
      for (;;) {
        if (i >= s.length) throw new DaxSyntaxError(`Unterminated ${c === '"' ? 'string' : 'identifier'}`, pos);
        if (s[i] === close) {
          if (s[i + 1] === close) { v += close; i += 2; continue; }
          i++;
          break;
        }
        v += s[i++];
      }
      if (c === '[') out.push({ t: 'bracket', v, pos, end: i });
      else out.push({ t: c === '"' ? 'str' : 'quoted', v, pos });
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(s[i + 1] ?? ''))) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i))!;
      out.push({ t: 'num', v: Number(m[0]), pos });
      i += m[0].length;
      continue;
    }
    if (isWordStart(c)) {
      while (i < s.length && isWordPart(s[i])) i++;
      out.push({ t: 'word', v: s.slice(pos, i), pos });
      continue;
    }
    const two = s.slice(i, i + 2);
    if (['<>', '<=', '>=', '==', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two, pos });
      i += 2;
      continue;
    }
    if ('+-*/^&=<>(){},'.includes(c)) {
      out.push({ t: 'op', v: c, pos });
      i++;
      continue;
    }
    throw new DaxSyntaxError(`Unexpected character '${c}'`, pos);
  }
  out.push({ t: 'eof', pos: s.length });
  return out;
}

const COMPARE = new Set(['=', '==', '<>', '<', '<=', '>', '>=']);

/** A `table[column]` reference in a formula; `start`/`end` span its `[column]` part in the text. */
export interface DaxColumnRef { table: string; column: string; start: number; end: number }

class Parser {
  private i = 0;
  /** The variables that can be used here, the nearest last. */
  private scope: { name: string; id: number }[] = [];
  private varCount = 0;
  /** Every `table[column]` reference parsed, in order. */
  readonly columns: DaxColumnRef[] = [];
  /** Every table named on its own (`FILTER(sales, ...)`) and every `[name]` (a measure). */
  readonly tables: string[] = [];
  readonly measures: string[] = [];
  constructor(private toks: Tok[]) {}

  private get cur(): Tok { return this.toks[this.i]; }
  private isOp(v: string): boolean { const c = this.cur; return c.t === 'op' && c.v === v; }
  private isWord(v: string): boolean { const c = this.cur; return c.t === 'word' && c.v.toUpperCase() === v; }
  private fail(msg: string): never { throw new DaxSyntaxError(msg, this.cur.pos); }
  private expectOp(v: string): void {
    if (!this.isOp(v)) this.fail(this.cur.t === 'eof' ? `Expected '${v}' but reached end of input` : `Expected '${v}'`);
    this.i++;
  }

  parseAll(): DaxExpr {
    const e = this.expr();
    if (this.cur.t !== 'eof') this.fail('Unexpected token');
    return e;
  }

  private expr(): DaxExpr { return this.isWord('VAR') ? this.variable() : this.or(); }

  private variable(): DaxExpr {
    this.i++;
    const n = this.cur;
    if (n.t !== 'word') return this.fail('Expected a variable name');
    this.i++;
    this.expectOp('=');
    // A variable is not known inside its own value.
    const value = this.expr();
    const id = this.varCount++;
    this.scope.push({ name: n.v.toUpperCase(), id });
    let body: DaxExpr;
    if (this.isWord('VAR')) body = this.variable();
    else {
      if (!this.isWord('RETURN')) this.fail('Expected RETURN');
      this.i++;
      body = this.expr();
    }
    this.scope.pop();
    return { k: 'var', id, name: n.v, value, body };
  }

  private or(): DaxExpr {
    let l = this.and();
    while (this.isOp('||')) { this.i++; l = { k: 'bin', op: '||', l, r: this.and() }; }
    return l;
  }
  private and(): DaxExpr {
    let l = this.not();
    while (this.isOp('&&')) { this.i++; l = { k: 'bin', op: '&&', l, r: this.not() }; }
    return l;
  }
  private not(): DaxExpr {
    if (this.isWord('NOT')) { this.i++; return { k: 'not', e: this.not() }; }
    return this.compare();
  }
  /** Comparisons and IN share one level. */
  private compare(): DaxExpr {
    let l = this.concat();
    for (;;) {
      if (this.cur.t === 'op' && COMPARE.has(this.cur.v)) {
        const op = this.cur.v as DaxBinOp;
        this.i++;
        l = { k: 'bin', op, l, r: this.concat() };
      } else if (this.isWord('IN')) {
        this.i++;
        l = { k: 'bin', op: 'IN', l, r: this.concat() };
      } else return l;
    }
  }
  private concat(): DaxExpr {
    let l = this.add();
    while (this.isOp('&')) { this.i++; l = { k: 'bin', op: '&', l, r: this.add() }; }
    return l;
  }
  private add(): DaxExpr {
    let l = this.mul();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.cur as { v: string }).v as DaxBinOp;
      this.i++;
      l = { k: 'bin', op, l, r: this.mul() };
    }
    return l;
  }
  private mul(): DaxExpr {
    let l = this.unarySign();
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.cur as { v: string }).v as DaxBinOp;
      this.i++;
      l = { k: 'bin', op, l, r: this.unarySign() };
    }
    return l;
  }
  private unarySign(): DaxExpr {
    if (this.isOp('-')) { this.i++; return { k: 'neg', e: this.unarySign() }; }
    if (this.isOp('+')) { this.i++; return this.unarySign(); }
    return this.pow();
  }
  /** ^ binds tightest and is left-associative: 2^3^2 = (2^3)^2. */
  private pow(): DaxExpr {
    let l = this.primary();
    while (this.isOp('^')) { this.i++; l = { k: 'bin', op: '^', l, r: this.powOperand() }; }
    return l;
  }
  /** Right operand of ^: optional signs then a primary (no nested ^, keeping left-assoc). */
  private powOperand(): DaxExpr {
    if (this.isOp('-')) { this.i++; return { k: 'neg', e: this.powOperand() }; }
    if (this.isOp('+')) { this.i++; return this.powOperand(); }
    return this.primary();
  }

  private primary(): DaxExpr {
    const c = this.cur;
    switch (c.t) {
      case 'num': this.i++; return { k: 'num', v: c.v };
      case 'str': this.i++; return { k: 'str', v: c.v };
      case 'bracket': this.i++; this.measures.push(c.v); return { k: 'bracket', name: c.v };
      case 'quoted': this.i++; return this.afterTableName(c.v);
      case 'word': return this.word(c);
      case 'op':
        if (c.v === '(') {
          this.i++;
          const e = this.expr();
          this.expectOp(')');
          return e;
        }
        if (c.v === '{') return this.list();
        return this.fail(`Unexpected '${c.v}'`);
      default:
        return this.fail('Unexpected end of input');
    }
  }

  private afterTableName(name: string): DaxExpr {
    const n = this.cur;
    if (n.t === 'bracket') {
      this.i++;
      this.columns.push({ table: name, column: n.v, start: n.pos, end: n.end });
      return { k: 'col', table: name, name: n.v };
    }
    this.tables.push(name);
    return { k: 'tableRef', name };
  }

  private word(c: Extract<Tok, { t: 'word' }>): DaxExpr {
    const up = c.v.toUpperCase();
    if (up === 'VAR') return this.variable();
    if (up === 'RETURN') this.fail('RETURN without VAR');
    this.i++;
    if (this.isOp('(')) {
      this.i++;
      const args = this.args();
      if (up === 'TRUE' || up === 'FALSE' || up === 'BLANK') {
        if (args.length) this.fail(`${up}() takes no arguments`);
        return up === 'BLANK' ? { k: 'blank' } : { k: 'bool', v: up === 'TRUE' };
      }
      return { k: 'call', fn: up, args };
    }
    if (this.cur.t === 'bracket') return this.afterTableName(c.v);
    const known = this.scope.filter((v) => v.name === up).pop();
    if (known) return { k: 'varRef', id: known.id, name: c.v };
    if (up === 'TRUE') return { k: 'bool', v: true };
    if (up === 'FALSE') return { k: 'bool', v: false };
    if (KEYWORDS.has(up)) return { k: 'kw', v: up };
    this.tables.push(c.v);
    return { k: 'tableRef', name: c.v };
  }

  /** Parses call arguments after '(' through the closing ')'. */
  private args(): (DaxExpr | null)[] {
    const args: (DaxExpr | null)[] = [];
    if (this.isOp(')')) { this.i++; return args; }
    for (;;) {
      if (this.isOp(',') || this.isOp(')')) args.push(null);
      else args.push(this.expr());
      if (this.isOp(',')) { this.i++; continue; }
      this.expectOp(')');
      return args;
    }
  }

  /** A row `(a, b)` of a table constructor; undefined (nothing read) for a value that only starts with a bracket. */
  private tuple(): DaxExpr[] | undefined {
    if (!this.isOp('(')) return undefined;
    const start = this.i++;
    const row: DaxExpr[] = [this.expr()];
    if (!this.isOp(',')) { this.i = start; return undefined; }
    while (this.isOp(',')) { this.i++; row.push(this.expr()); }
    this.expectOp(')');
    return row;
  }

  private list(): DaxExpr {
    this.expectOp('{');
    const items: DaxExpr[][] = [];
    if (this.isOp('}')) { this.i++; return { k: 'list', items }; }
    for (;;) {
      if (this.isOp('{')) {
        this.i++;
        const row: DaxExpr[] = [this.expr()];
        while (this.isOp(',')) { this.i++; row.push(this.expr()); }
        this.expectOp('}');
        items.push(row);
      } else items.push(this.tuple() ?? [this.expr()]);
      if (this.isOp(',')) { this.i++; continue; }
      this.expectOp('}');
      return { k: 'list', items };
    }
  }
}

export function parseDax(text: string): DaxExpr {
  return new Parser(tokenize(text)).parseAll();
}

/**
 * What a formula refers to, read by the parser itself (so text in strings and comments is never taken for a
 * reference): its `table[column]` references with their positions, the tables it names on their own, and the
 * `[name]`s it uses (measures). Throws DaxSyntaxError when the formula doesn't parse.
 */
export function daxReferences(text: string): { columns: DaxColumnRef[]; tables: string[]; measures: string[] } {
  const p = new Parser(tokenize(text));
  p.parseAll();
  return { columns: p.columns, tables: p.tables, measures: p.measures };
}

