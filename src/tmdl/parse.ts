export interface TmdlNode {
  kind: string;
  name?: string;
  expression?: string;
  props: Record<string, string>;
  children: TmdlNode[];
  /** Offsets into the original text: start of the node's first line, end of its last non-blank line (no EOL). */
  start: number;
  end: number;
}

export interface TmdlDocument {
  path: string;
  text: string;
  roots: TmdlNode[];
}

/** Keywords that open an object node (as opposed to a `key: value` property or flag). */
const OBJECT_KINDS = new Set([
  'model', 'database', 'table', 'column', 'measure', 'partition', 'hierarchy', 'level', 'relationship',
  'annotation', 'ref', 'culture', 'cultureInfo', 'role', 'perspective', 'expression', 'dataSource',
  'calculationGroup', 'calculationItem', 'extendedProperty', 'tablePermission', 'columnPermission',
  'roleMember', 'member', 'function', 'userDefinedFunction', 'queryGroup', 'perspectiveTable',
  'perspectiveColumn', 'perspectiveMeasure', 'perspectiveHierarchy', 'translation', 'linguisticMetadata',
]);

interface Line {
  start: number;
  end: number; // exclusive, without EOL
  indent: number;
  content: string; // trimmed
  blank: boolean;
}

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let pos = 0;
  while (pos <= text.length) {
    let nl = text.indexOf('\n', pos);
    const hasNl = nl !== -1;
    if (!hasNl) nl = text.length;
    let end = nl;
    if (end > pos && text[end - 1] === '\r') end--;
    let raw = text.slice(pos, end);
    if (pos === 0 && raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
    let indent = 0;
    while (indent < raw.length && (raw[indent] === '\t' || raw[indent] === ' ')) indent++;
    const content = raw.trim();
    lines.push({ start: pos, end, indent, content, blank: content === '' });
    if (!hasNl) break;
    pos = nl + 1;
  }
  return lines;
}

/** Splits `rest` into [name, remainder-after-first-top-level '=' or undefined]. */
function splitNameAndExpr(rest: string): { name?: string; expr?: string } {
  let i = 0;
  let name = '';
  const s = rest.trimStart();
  if (s === '') return {};
  if (s[0] === "'") {
    i = 1;
    while (i < s.length) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") { name += "'"; i += 2; continue; }
        i++;
        break;
      }
      name += s[i++];
    }
  } else {
    while (i < s.length && !/\s/.test(s[i]) && s[i] !== '=') name += s[i++];
  }
  const after = s.slice(i).trimStart();
  if (after.startsWith('=')) return { name, expr: after.slice(1).trim() };
  return { name };
}

function dedent(lines: string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && lines[b - 1].trim() === '') b--;
  const body = lines.slice(a, b);
  let common = Infinity;
  for (const l of body) {
    if (l.trim() === '') continue;
    let n = 0;
    while (n < l.length && (l[n] === '\t' || l[n] === ' ')) n++;
    common = Math.min(common, n);
  }
  if (!isFinite(common)) common = 0;
  return body.map((l) => (l.trim() === '' ? '' : l.slice(common).replace(/\s+$/, ''))).join('\n');
}

export function parseTmdl(path: string, text: string): TmdlDocument {
  const lines = splitLines(text);
  const roots: TmdlNode[] = [];
  const stack: { indent: number; node: TmdlNode }[] = [];
  let pendingDesc: string[] = [];

  const extend = (end: number) => {
    for (const s of stack) s.node.end = Math.max(s.node.end, end);
  };

  /** Reads continuation lines for an expression opened at line `i` with indent `base`. Returns [exprText, nextIndex]. */
  const readExpression = (i: number, base: number, first: string): { expr: string; next: number } => {
    const body: string[] = first !== '' ? [first] : [];
    let j = i + 1;
    let lastNonBlank = i;
    while (j < lines.length) {
      const l = lines[j];
      if (l.blank) { j++; continue; }
      if (l.indent < base + 2) break;
      // keep blank lines between non-blank continuation lines
      for (let k = lastNonBlank + 1; k < j; k++) body.push('');
      body.push(lines[j].end > lines[j].start ? text.slice(lines[j].start, lines[j].end).replace(/^﻿/, '') : '');
      lastNonBlank = j;
      j++;
    }
    const hasBody = lastNonBlank > i;
    let expr: string;
    if (first !== '' && hasBody) {
      // inline start followed by indented continuation: first line is already trimmed, rest dedented together
      expr = first + '\n' + dedent(body.slice(1));
    } else if (first !== '') {
      expr = first;
    } else {
      expr = dedent(body);
    }
    return { expr, next: lastNonBlank + 1 };
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.blank) { i++; continue; }

    if (line.content.startsWith('///')) {
      pendingDesc.push(line.content.slice(3).replace(/^ /, ''));
      i++;
      continue;
    }

    while (stack.length && stack[stack.length - 1].indent >= line.indent) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].node : undefined;
    const content = line.content;

    // `key: value` property inside a node
    const propMatch = parent ? /^([A-Za-z_][\w.]*)\s*:\s?(.*)$/.exec(content) : null;
    const firstWord = /^[^\s=:]+/.exec(content)?.[0] ?? '';
    // `culture: en-US` is a property even though `culture` also opens an object (`culture en-US`).
    if (parent && propMatch && (!OBJECT_KINDS.has(firstWord) || /^[A-Za-z_][\w.]*:/.test(content))) {
      parent.props[propMatch[1]] = propMatch[2].trim();
      extend(line.end);
      i++;
      pendingDesc = [];
      continue;
    }

    // `key =` expression property inside a node (e.g. `source =`)
    if (parent && !OBJECT_KINDS.has(firstWord)) {
      const m = /^([A-Za-z_][\w.]*)\s*=\s*(.*)$/.exec(content);
      if (m) {
        const { expr, next } = readExpression(i, line.indent, m[2]);
        parent.props[m[1]] = expr;
        extend(lines[next - 1].end);
        i = next;
        pendingDesc = [];
        continue;
      }
    }

    const kindMatch = /^[^\s=:]+/.exec(content);
    const kind = kindMatch ? kindMatch[0] : content;
    const rest = content.slice(kind.length);
    const node: TmdlNode = { kind, props: {}, children: [], start: line.start, end: line.end };

    if (kind === 'ref') {
      const r = /^\s*(\S+)\s+(.*)$/.exec(rest);
      if (r) {
        node.props.refKind = r[1];
        node.name = splitNameAndExpr(r[2]).name;
      }
    } else {
      const { name, expr } = splitNameAndExpr(rest);
      if (name !== undefined && name !== '') node.name = name;
      if (expr !== undefined) {
        const { expr: e, next } = readExpression(i, line.indent, expr);
        node.expression = e;
        node.end = lines[next - 1].end;
        i = next - 1;
      }
    }

    if (pendingDesc.length) node.props.description = pendingDesc.join('\n');
    pendingDesc = [];

    if (!parent) {
      roots.push(node);
    } else if (!OBJECT_KINDS.has(kind) && node.name === undefined && node.expression === undefined) {
      // bare flag (e.g. `isHidden`) unless it opens a nested block
      let j = i + 1;
      while (j < lines.length && lines[j].blank) j++;
      const opensBlock = j < lines.length && lines[j].indent > line.indent;
      if (!opensBlock) {
        parent.props[kind] = '';
        extend(line.end);
        i++;
        continue;
      }
      parent.children.push(node);
    } else {
      parent.children.push(node);
    }
    extend(node.end);
    stack.push({ indent: line.indent, node });
    i++;
  }

  return { path, text, roots };
}

/** Release 1 never rewrites files: the printer returns the original text unchanged. */
export function printTmdl(doc: TmdlDocument): string {
  return doc.text;
}
