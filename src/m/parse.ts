/** Parser for the subset of Power Query M that release 1 understands. */

export type MExpr =
  | { k: 'let'; bindings: { name: string; value: MExpr }[]; body: MExpr }
  | { k: 'id'; name: string }
  | { k: 'str'; value: string }
  | { k: 'num'; value: number; text: string }
  | { k: 'bool'; value: boolean }
  | { k: 'null' }
  | { k: 'record'; fields: { name: string; value: MExpr }[] }
  | { k: 'list'; items: MExpr[] }
  | { k: 'call'; fn: MExpr; args: MExpr[] }
  | { k: 'concat'; l: MExpr; r: MExpr }
  | { k: 'type'; name: string }
  | { k: 'tableType'; columns: { name: string; type: string }[] };

export class MSyntaxError extends Error {
  constructor(message: string, public pos: number) {
    super(`M syntax error at ${pos}: ${message}`);
    this.name = 'MSyntaxError';
  }
}

type Tok =
  | { t: 'id'; v: string; pos: number }
  | { t: 'qid'; v: string; pos: number }
  | { t: 'str'; v: string; pos: number }
  | { t: 'num'; v: string; pos: number }
  | { t: 'p'; v: string; pos: number }
  | { t: 'eof'; pos: number };

const ID_RE = /[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*/uy;
const HASH_RE = /#[\p{L}_][\p{L}\p{N}_]*/uy;
const NUM_RE = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

function decodeEscape(src: string, at: number): { text: string; end: number } {
  // `at` points at '#', followed by '('.
  const close = src.indexOf(')', at);
  if (close < 0) throw new MSyntaxError('unterminated #( escape', at);
  let text = '';
  for (const raw of src.slice(at + 2, close).split(',')) {
    const part = raw.trim();
    if (part === 'lf') text += String.fromCharCode(10);
    else if (part === 'cr') text += String.fromCharCode(13);
    else if (part === 'tab') text += String.fromCharCode(9);
    else if (part === '#') text += '#';
    else if (/^[0-9a-fA-F]{4}$/.test(part) || /^[0-9a-fA-F]{8}$/.test(part)) {
      const cp = parseInt(part, 16);
      if (cp > 0x10ffff) throw new MSyntaxError(`invalid code point #(${part})`, at);
      text += String.fromCodePoint(cp);
    } else throw new MSyntaxError(`unsupported escape #(${part})`, at);
  }
  return { text, end: close + 1 };
}

function readQuoted(src: string, start: number): { value: string; end: number } {
  let out = '';
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '"') {
      if (src[i + 1] === '"') { out += '"'; i += 2; continue; }
      return { value: out, end: i + 1 };
    }
    if (src[i] === '#' && src[i + 1] === '(') {
      const esc = decodeEscape(src, i);
      out += esc.text;
      i = esc.end;
      continue;
    }
    out += src[i++];
  }
  throw new MSyntaxError('unterminated string', start);
}

function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new MSyntaxError('unterminated comment', i);
      i = end + 2;
      continue;
    }
    if (c === '"') {
      const { value, end } = readQuoted(src, i);
      toks.push({ t: 'str', v: value, pos: i });
      i = end;
      continue;
    }
    if (c === '#' && src[i + 1] === '"') {
      const { value, end } = readQuoted(src, i + 1);
      toks.push({ t: 'qid', v: value, pos: i });
      i = end;
      continue;
    }
    if (c === '#') {
      HASH_RE.lastIndex = i;
      const m = HASH_RE.exec(src);
      if (!m) throw new MSyntaxError("unexpected '#'", i);
      toks.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      NUM_RE.lastIndex = i;
      const m = NUM_RE.exec(src)!;
      toks.push({ t: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    ID_RE.lastIndex = i;
    const m = ID_RE.exec(src);
    if (m) {
      toks.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if ('(){}[],=-&'.includes(c)) {
      toks.push({ t: 'p', v: c, pos: i });
      i++;
      continue;
    }
    throw new MSyntaxError(`unexpected character '${c}'`, i);
  }
  toks.push({ t: 'eof', pos: src.length });
  return toks;
}

class Parser {
  private i = 0;
  constructor(private toks: Tok[]) {}

  private get cur(): Tok { return this.toks[this.i]; }
  private isP(v: string): boolean { return this.cur.t === 'p' && this.cur.v === v; }
  private isKw(v: string): boolean { return this.cur.t === 'id' && this.cur.v === v; }
  private expectP(v: string): void {
    if (!this.isP(v)) throw new MSyntaxError(`expected '${v}'`, this.cur.pos);
    this.i++;
  }
  private expectKw(v: string): void {
    if (!this.isKw(v)) throw new MSyntaxError(`expected '${v}'`, this.cur.pos);
    this.i++;
  }

  parseAll(): MExpr {
    const e = this.expr();
    if (this.cur.t !== 'eof') throw new MSyntaxError('unexpected trailing input', this.cur.pos);
    return e;
  }

  private expr(): MExpr {
    if (this.isKw('let')) return this.letExpr();
    let e = this.postfix();
    while (this.isP('&')) { this.i++; e = { k: 'concat', l: e, r: this.postfix() }; }
    // What a value says about itself (`meta [IsParameterQuery=true]`) does not change it.
    if (this.isKw('meta')) { this.i++; this.postfix(); }
    return e;
  }

  private postfix(): MExpr {
    let e = this.primary();
    while (this.isP('(')) {
      this.i++;
      const args: MExpr[] = [];
      if (!this.isP(')')) {
        args.push(this.expr());
        while (this.isP(',')) { this.i++; args.push(this.expr()); }
      }
      this.expectP(')');
      e = { k: 'call', fn: e, args };
    }
    return e;
  }

  private letExpr(): MExpr {
    this.expectKw('let');
    const bindings: { name: string; value: MExpr }[] = [];
    for (;;) {
      const name = this.name();
      this.expectP('=');
      bindings.push({ name, value: this.expr() });
      if (this.isP(',')) { this.i++; continue; }
      break;
    }
    this.expectKw('in');
    return { k: 'let', bindings, body: this.expr() };
  }

  /** A binding / field name: plain or `#"quoted"` identifier. */
  private name(): string {
    const t = this.cur;
    if (t.t === 'id' || t.t === 'qid') { this.i++; return t.v; }
    throw new MSyntaxError('expected a name', t.pos);
  }

  private typeName(): string {
    if (this.isKw('nullable')) this.i++;
    if (this.isKw('type')) this.i++;
    const t = this.cur;
    if (t.t !== 'id') throw new MSyntaxError('expected a type name', t.pos);
    this.i++;
    return t.v;
  }

  private primary(): MExpr {
    const t = this.cur;
    switch (t.t) {
      case 'str': this.i++; return { k: 'str', value: t.v };
      case 'qid': this.i++; return { k: 'id', name: t.v };
      case 'num': this.i++; return { k: 'num', value: Number(t.v), text: t.v };
      case 'p':
        if (t.v === '{') return this.list();
        if (t.v === '[') return this.record();
        if (t.v === '-' && this.toks[this.i + 1].t === 'num') {
          const n = this.toks[this.i + 1] as Extract<Tok, { t: 'num' }>;
          this.i += 2;
          return { k: 'num', value: -Number(n.v), text: `-${n.v}` };
        }
        if (t.v === '(') {
          this.i++;
          const e = this.expr();
          this.expectP(')');
          return e;
        }
        throw new MSyntaxError(`unexpected '${t.v}'`, t.pos);
      case 'id':
        if (t.v === 'true' || t.v === 'false') { this.i++; return { k: 'bool', value: t.v === 'true' }; }
        if (t.v === 'null') { this.i++; return { k: 'null' }; }
        if (t.v === 'type') return this.typeExpr();
        if (t.v === 'let') return this.letExpr();
        this.i++;
        return { k: 'id', name: t.v };
      default:
        throw new MSyntaxError('unexpected end of input', t.pos);
    }
  }

  private typeExpr(): MExpr {
    this.expectKw('type');
    if (this.isKw('table') && this.toks[this.i + 1].t === 'p' && (this.toks[this.i + 1] as { v: string }).v === '[') {
      this.i += 2;
      const columns: { name: string; type: string }[] = [];
      while (!this.isP(']')) {
        const name = this.name();
        this.expectP('=');
        columns.push({ name, type: this.typeName() });
        if (this.isP(',')) this.i++;
        else break;
      }
      this.expectP(']');
      return { k: 'tableType', columns };
    }
    return { k: 'type', name: this.typeName() };
  }

  private list(): MExpr {
    this.expectP('{');
    const items: MExpr[] = [];
    while (!this.isP('}')) {
      items.push(this.expr());
      if (this.isP(',')) this.i++;
      else break;
    }
    this.expectP('}');
    return { k: 'list', items };
  }

  private record(): MExpr {
    this.expectP('[');
    const fields: { name: string; value: MExpr }[] = [];
    while (!this.isP(']')) {
      const name = this.name();
      this.expectP('=');
      fields.push({ name, value: this.expr() });
      if (this.isP(',')) this.i++;
      else break;
    }
    this.expectP(']');
    return { k: 'record', fields };
  }
}

export function parseM(text: string): MExpr {
  return new Parser(lex(text)).parseAll();
}
