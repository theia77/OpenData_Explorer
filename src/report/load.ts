import { joinPath, type ProjectFiles } from '../project/files';
import type {
  AggFn, Condition, FieldRef, FilterDef, Literal, Page, Projection, Report, Theme, Visual,
} from './types';

type Json = any; // PBIR JSON is schema-less here; shapes are validated by the mappers below.

export function parseLiteral(s: string): Literal {
  const t = s.trim();
  if (t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  const dt = /^datetime'(.*)'$/.exec(t);
  if (dt) return dt[1];
  const str = /^'([\s\S]*)'$/.exec(t);
  if (str) return str[1].replace(/''/g, "'");
  const num = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[LDM]?$/.exec(t);
  if (num) return Number(num[1]);
  return t;
}

function unwrapLiteral(v: Json): Literal | undefined {
  const lit = v?.expr?.Literal?.Value ?? v?.solid?.color?.expr?.Literal?.Value;
  return typeof lit === 'string' ? parseLiteral(lit) : undefined;
}

export function objectProp(objs: Record<string, unknown>, obj: string, prop: string): Literal | undefined {
  const entry = (objs as Json)?.[obj]?.[0]?.properties?.[prop];
  return entry === undefined ? undefined : unwrapLiteral(entry);
}

const AGG_FNS: Record<number, AggFn> = { 0: 'sum', 1: 'avg', 2: 'count', 3: 'min', 4: 'max', 5: 'distinctcount' };
const CMP: Record<number, '=' | '>' | '>=' | '<' | '<='> = { 0: '=', 1: '>', 2: '>=', 3: '<', 4: '<=' };

type Aliases = Record<string, string>;

/** Maps a PBIR field expression to a FieldRef; returns null when the shape is not recognized. */
function parseField(f: Json, aliases: Aliases = {}): { ref: FieldRef; unsupported?: string } | null {
  const entity = (e: Json): string | undefined => {
    const sr = e?.Expression?.SourceRef;
    return sr?.Entity ?? (sr?.Source !== undefined ? aliases[sr.Source] ?? sr.Source : undefined);
  };
  if (f?.Column || f?.Measure) {
    const kind = f.Column ? 'column' : 'measure';
    const body = f.Column ?? f.Measure;
    const table = entity(body);
    if (table === undefined || typeof body.Property !== 'string') return null;
    return { ref: { kind, table, name: body.Property } };
  }
  if (f?.Aggregation) {
    const inner = f.Aggregation.Expression?.Column;
    const table = entity(inner);
    if (table === undefined || typeof inner?.Property !== 'string') return null;
    const fn = AGG_FNS[f.Aggregation.Function];
    if (!fn) {
      return {
        ref: { kind: 'aggregation', table, name: inner.Property, fn: 'sum' },
        unsupported: `Aggregation.Function=${f.Aggregation.Function}`,
      };
    }
    return { ref: { kind: 'aggregation', table, name: inner.Property, fn } };
  }
  return null;
}

const PLACEHOLDER: FieldRef = { kind: 'column', table: '', name: '' };

function parseProjection(p: Json): Projection {
  const f = parseField(p.field);
  const out: Projection = {
    field: f?.ref ?? PLACEHOLDER,
    queryRef: p.queryRef ?? '',
  };
  if (p.displayName !== undefined) out.displayName = p.displayName;
  if (!f) out.unsupported = Object.keys(p.field ?? {})[0] ?? 'field';
  else if (f.unsupported) out.unsupported = f.unsupported;
  return out;
}

class Unsupported extends Error {}

function litValue(e: Json): Literal {
  const v = e?.Literal?.Value;
  if (typeof v !== 'string') throw new Unsupported(Object.keys(e ?? {})[0] ?? 'literal');
  return parseLiteral(v);
}

function parseCondition(c: Json, aliases: Aliases, subqueries: Record<string, Json>): Condition {
  if (c?.Comparison) {
    const cmp = CMP[c.Comparison.ComparisonKind];
    if (!cmp) throw new Unsupported(`Comparison.ComparisonKind=${c.Comparison.ComparisonKind}`);
    return { op: 'cmp', cmp, value: litValue(c.Comparison.Right) };
  }
  if (c?.In) {
    const tableSrc = c.In.Table?.SourceRef?.Source;
    if (tableSrc !== undefined && subqueries[tableSrc]) return parseTopN(subqueries[tableSrc], aliases);
    if (!Array.isArray(c.In.Values) || (c.In.Expressions?.length ?? 1) !== 1) throw new Unsupported('In');
    return { op: 'in', values: c.In.Values.map((row: Json[]) => litValue(row[0])) };
  }
  if (c?.Not) return { op: 'not', of: parseCondition(c.Not.Expression, aliases, subqueries) };
  for (const key of ['And', 'Or'] as const) {
    if (c?.[key]) {
      return {
        op: key === 'And' ? 'and' : 'or',
        left: parseCondition(c[key].Left, aliases, subqueries),
        right: parseCondition(c[key].Right, aliases, subqueries),
      };
    }
  }
  throw new Unsupported(Object.keys(c ?? {})[0] ?? 'condition');
}

function parseTopN(query: Json, aliases: Aliases): Condition {
  const order = query?.Query?.OrderBy?.[0];
  const top = query?.Query?.Top;
  const innerAliases: Aliases = { ...aliases };
  for (const s of query?.Query?.From ?? []) if (s.Entity) innerAliases[s.Name] = s.Entity;
  const by = parseField(order?.Expression, innerAliases);
  if (typeof top !== 'number' || !by || (order.Direction !== 1 && order.Direction !== 2)) throw new Unsupported('TopN');
  return { op: 'topn', n: top, by: by.ref, dir: order.Direction === 2 ? 'top' : 'bottom' };
}

function parseFilter(f: Json): FilterDef {
  const field = parseField(f.field);
  const name = String(f.name ?? '');
  if (!field) {
    return { name, field: PLACEHOLDER, condition: null, unsupported: Object.keys(f.field ?? {})[0] ?? 'field' };
  }
  const def: FilterDef = { name, field: field.ref, condition: null };
  const q = f.filter;
  if (!q) return def;
  try {
    const aliases: Aliases = {};
    const subqueries: Record<string, Json> = {};
    for (const s of q.From ?? []) {
      if (s.Entity) aliases[s.Name] = s.Entity;
      else if (s.Expression?.Subquery) subqueries[s.Name] = s.Expression.Subquery;
    }
    const conds: Condition[] = (q.Where ?? []).map((w: Json) => parseCondition(w.Condition, aliases, subqueries));
    if (conds.length === 0) return def;
    def.condition = conds.reduce((left, right) => ({ op: 'and', left, right }));
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e;
    def.condition = null;
    def.unsupported = e.message;
  }
  return def;
}

function parseFilters(cfg: Json): FilterDef[] {
  return (cfg?.filters ?? []).map(parseFilter);
}

function parseVisual(v: Json): Visual {
  const roles: Record<string, Projection[]> = {};
  const qs = v.visual?.query?.queryState ?? {};
  for (const [role, def] of Object.entries<Json>(qs)) roles[role] = (def.projections ?? []).map(parseProjection);
  const sort: Visual['sort'] = [];
  for (const s of v.visual?.query?.sortDefinition?.sort ?? []) {
    const f = parseField(s.field);
    if (f) sort.push({ field: f.ref, dir: s.direction === 'Descending' ? 'desc' : 'asc' });
  }
  const p = v.position ?? {};
  return {
    name: v.name,
    type: v.visual?.visualType ?? '',
    x: p.x ?? 0, y: p.y ?? 0, z: p.z ?? 0, width: p.width ?? 0, height: p.height ?? 0,
    roles,
    sort,
    filters: parseFilters(v.filterConfig),
    objects: v.visual?.objects ?? {},
    vcObjects: v.visual?.visualContainerObjects ?? {},
    raw: v,
  };
}

async function readJson(files: ProjectFiles, path: string): Promise<Json> {
  return JSON.parse(await files.readText(path));
}

async function tryReadJson(files: ProjectFiles, path: string): Promise<Json | undefined> {
  return files.list().includes(path) ? readJson(files, path) : undefined;
}

async function loadTheme(files: ProjectFiles, reportDir: string, report: Json): Promise<Theme> {
  const collection = report.themeCollection ?? {};
  const load = async (ref: Json): Promise<Json> => {
    if (!ref?.name || !ref.type) return {};
    for (const pkg of report.resourcePackages ?? []) {
      if (pkg.type !== ref.type) continue;
      const item = (pkg.items ?? []).find((i: Json) => i.name === ref.name);
      if (!item) continue;
      return (await tryReadJson(files, joinPath(reportDir, `StaticResources/${pkg.name}/${item.path}`))) ?? {};
    }
    return {};
  };
  const base = await load(collection.baseTheme);
  const custom = await load(collection.customTheme);
  const textClasses: Theme['textClasses'] = {};
  for (const k of new Set([...Object.keys(base.textClasses ?? {}), ...Object.keys(custom.textClasses ?? {})])) {
    textClasses[k] = { ...base.textClasses?.[k], ...custom.textClasses?.[k] };
  }
  const raw = { ...base, ...custom, textClasses };
  return {
    dataColors: raw.dataColors ?? [],
    background: raw.background ?? '#FFFFFF',
    foreground: raw.foreground ?? '#000000',
    textClasses,
    raw,
  };
}

export async function loadReport(files: ProjectFiles, reportDir: string): Promise<Report> {
  const def = joinPath(reportDir, 'definition');
  const report = await readJson(files, `${def}/report.json`);
  const meta = (await tryReadJson(files, `${def}/pages/pages.json`)) ?? {};
  const all = files.list();
  const pageNames: string[] = meta.pageOrder ?? all
    .filter((p) => p.startsWith(`${def}/pages/`) && p.endsWith('/page.json'))
    .map((p) => p.slice(`${def}/pages/`.length).split('/')[0]);

  const pages: Page[] = [];
  for (const name of pageNames) {
    const dir = `${def}/pages/${name}`;
    const page = await readJson(files, `${dir}/page.json`);
    const visualPaths = all.filter((p) => p.startsWith(`${dir}/visuals/`) && p.endsWith('/visual.json')).sort();
    const visuals: Visual[] = [];
    for (const vp of visualPaths) visuals.push(parseVisual(await readJson(files, vp)));
    pages.push({
      name: page.name ?? name,
      displayName: page.displayName ?? name,
      width: page.width ?? 1280,
      height: page.height ?? 720,
      visuals,
      filters: parseFilters(page.filterConfig),
    });
  }
  return { pages, filters: parseFilters(report.filterConfig), theme: await loadTheme(files, reportDir, report) };
}
