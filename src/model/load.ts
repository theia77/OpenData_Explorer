import { parseM } from '../m/parse';
import type { ProjectFiles } from '../project/files';
import { joinPath } from '../project/files';
import { parseTmdl, type TmdlNode } from '../tmdl/parse';
import type { Column, DataType, Measure, Model, Partition, Relationship, Table, UnsupportedItem } from './types';

const DATA_TYPES: Record<string, DataType> = {
  int64: 'int64', double: 'double', decimal: 'decimal', string: 'string', boolean: 'boolean', datetime: 'dateTime',
};
/** Root kinds that are handled or harmless to ignore in release 1. */
const IGNORED_ROOTS = new Set(['annotation', 'ref', 'model', 'table', 'database', 'relationship', 'cultureInfo', 'culture']);
const IGNORED_TABLE_CHILDREN = new Set(['annotation', 'column', 'measure', 'partition', 'hierarchy', 'extendedProperty']);

function unquote(s: string): string {
  const t = s.trim();
  if (t.startsWith("'")) {
    let out = '';
    let i = 1;
    while (i < t.length) {
      if (t[i] === "'") {
        if (t[i + 1] === "'") { out += "'"; i += 2; continue; }
        i++;
        break;
      }
      out += t[i++];
    }
    return out;
  }
  return t;
}

/** Parses `Table.Col`, `'My Table'.'My Col'` into its parts. */
function parseColRef(ref: string): { table: string; column: string } {
  const s = ref.trim();
  let i = 0;
  if (s[0] === "'") {
    i = 1;
    while (i < s.length) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") { i += 2; continue; }
        i++;
        break;
      }
      i++;
    }
  } else {
    while (i < s.length && s[i] !== '.') i++;
  }
  return { table: unquote(s.slice(0, i)), column: unquote(s.slice(i + 1)) };
}

function isFlag(n: TmdlNode, key: string): boolean {
  return key in n.props && n.props[key].toLowerCase() !== 'false';
}

function loadColumn(table: string, n: TmdlNode, unsupported: UnsupportedItem[]): Column {
  const name = n.name ?? '';
  let dataType: DataType = 'string';
  const raw = n.props.dataType;
  if (raw !== undefined) {
    const mapped = DATA_TYPES[raw.toLowerCase()];
    if (mapped) dataType = mapped;
    else unsupported.push({ where: `column ${table}[${name}]`, reason: `data type '${raw}' is not supported` });
  }
  const col: Column = {
    table,
    name,
    dataType,
    summarizeBy: n.props.summarizeBy ?? 'default',
    isHidden: isFlag(n, 'isHidden'),
  };
  if (n.props.sourceColumn !== undefined) col.sourceColumn = n.props.sourceColumn.replace(/^\[(.*)\]$/, '$1');
  if (n.expression !== undefined && n.expression !== '') col.expression = n.expression;
  if (n.props.formatString !== undefined) col.formatString = n.props.formatString;
  if (n.props.dataCategory !== undefined) col.dataCategory = n.props.dataCategory;
  if (n.props.sortByColumn !== undefined) col.sortByColumn = unquote(n.props.sortByColumn);
  return col;
}

function loadPartition(n: TmdlNode): Partition {
  const source = n.props.source ?? '';
  const type = (n.expression ?? n.props.sourceType ?? '').toLowerCase();
  if (type === 'm') return { kind: 'm', expression: source };
  if (type === 'calculated') return { kind: 'calculated', expression: source };
  return { kind: 'other', raw: source || n.expression || '' };
}

function loadTable(n: TmdlNode, unsupported: UnsupportedItem[]): Table {
  const name = n.name ?? '';
  const t: Table = { name, columns: [], measures: [], partitions: [] };
  for (const c of n.children) {
    if (c.kind === 'column') t.columns.push(loadColumn(name, c, unsupported));
    else if (c.kind === 'measure') {
      const m: Measure = { table: name, name: c.name ?? '', expression: c.expression ?? '' };
      if (c.props.formatString !== undefined) m.formatString = c.props.formatString;
      t.measures.push(m);
    } else if (c.kind === 'partition') t.partitions.push(loadPartition(c));
    if (!IGNORED_TABLE_CHILDREN.has(c.kind)) {
      unsupported.push({ where: `${c.kind}${c.name ? ' ' + c.name : ''} in table ${name}`, reason: `${c.kind} is not supported` });
    }
  }
  // "Mark as date table" keeps the date column as the table's key.
  const key = (n.props.dataCategory ?? '').toLowerCase() === 'time' ? n.children.find((c) => c.kind === 'column' && isFlag(c, 'isKey')) : undefined;
  if (key?.name !== undefined) t.dateColumn = key.name;
  return t;
}

/** The text a shared query holds, when it is a text parameter. */
function textParameter(n: TmdlNode): string | undefined {
  try {
    const e = parseM(n.expression ?? '');
    return e.k === 'str' ? e.value : undefined;
  } catch {
    return undefined;
  }
}

function loadRelationship(n: TmdlNode): Relationship {
  const from = parseColRef(n.props.fromColumn ?? '');
  const to = parseColRef(n.props.toColumn ?? '');
  return {
    name: n.name ?? '',
    fromTable: from.table,
    fromColumn: from.column,
    toTable: to.table,
    toColumn: to.column,
    crossFilter: (n.props.crossFilteringBehavior ?? '').toLowerCase() === 'bothdirections' ? 'both' : 'single',
    isActive: (n.props.isActive ?? 'true').toLowerCase() !== 'false',
    ...(n.props.joinOnDateBehavior === 'datePartOnly' ? { datePartOnly: true } : {}),
  };
}

/** The `where` of the model.unsupported item that makes a relationship unusable for filter propagation and RELATED. */
export const relationshipWhere = (name: string) => `relationship ${name}`;

/** Why a relationship cannot be modelled as an ordinary many-to-one key match, if it cannot. */
function relationshipProblem(n: TmdlNode): string | undefined {
  if ((n.props.toCardinality ?? '').toLowerCase() === 'many') return 'many-to-many relationship';
  if ((n.props.fromCardinality ?? '').toLowerCase() === 'one') return 'one-to-one relationship';
  if (n.props.joinOnDateBehavior !== undefined && n.props.joinOnDateBehavior !== 'datePartOnly') return `relationship joinOnDateBehavior ${n.props.joinOnDateBehavior}`;
  return undefined;
}

/** A project saved without the TMDL option keeps its whole model in one model.bim file. */
export const OLD_MODEL_MESSAGE =
  "This project keeps its data model in an older format (model.bim), which this app can't read. In Power BI Desktop, save the project again in the newer TMDL format, then open that folder here.";

export async function loadModel(files: ProjectFiles, modelDir: string): Promise<Model> {
  const defDir = joinPath(modelDir, 'definition');
  const paths = files.list().filter((p) => p.startsWith(defDir + '/') && p.endsWith('.tmdl')).sort();
  if (paths.length === 0) {
    if (files.list().includes(joinPath(modelDir, 'model.bim'))) throw new Error(OLD_MODEL_MESSAGE);
    throw new Error(`No TMDL files found under ${defDir}`);
  }
  const docs = [];
  for (const p of paths) docs.push(parseTmdl(p, await files.readText(p)));

  const model: Model = { culture: 'en-US', sourceQueryCulture: 'en-US', valueFilterBehavior: 'automatic', tables: [], relationships: [], unsupported: [], parameters: {}, docs };
  for (const doc of docs) {
    for (const n of doc.roots) {
      if (n.kind === 'model') {
        if (n.props.culture) {
          model.culture = n.props.culture;
          model.sourceQueryCulture = n.props.culture; // the default when sourceQueryCulture is absent
        }
        if (n.props.sourceQueryCulture) model.sourceQueryCulture = n.props.sourceQueryCulture;
        if (n.props.valueFilterBehavior) model.valueFilterBehavior = n.props.valueFilterBehavior.toLowerCase();
      } else if (n.kind === 'table') model.tables.push(loadTable(n, model.unsupported));
      else if (n.kind === 'relationship') {
        const r = loadRelationship(n);
        model.relationships.push(r);
        const problem = relationshipProblem(n);
        if (problem) model.unsupported.push({ where: relationshipWhere(r.name), reason: problem });
      }
      const text = n.kind === 'expression' && n.name ? textParameter(n) : undefined;
      if (text !== undefined) model.parameters![n.name!] = text;
      else if (!IGNORED_ROOTS.has(n.kind)) {
        model.unsupported.push({ where: `${n.kind}${n.name ? ' ' + n.name : ''}`, reason: `${n.kind} is not supported` });
      }
    }
  }
  return model;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function findTable(m: Model, name: string): Table | undefined {
  return m.tables.find((t) => eq(t.name, name));
}
export function findColumn(m: Model, table: string, name: string): Column | undefined {
  return findTable(m, table)?.columns.find((c) => eq(c.name, name));
}
export function findMeasure(m: Model, name: string, table?: string): Measure | undefined {
  for (const t of m.tables) {
    if (table !== undefined && !eq(t.name, table)) continue;
    const hit = t.measures.find((x) => eq(x.name, name));
    if (hit) return hit;
  }
  return undefined;
}
