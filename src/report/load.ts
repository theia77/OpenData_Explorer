import { joinPath, type ProjectFiles } from '../project/files';
import { isSlicer } from '../builder/roles';
import { isRange } from '../query/slicer';
import { applyPowerBiLook, pageBehind } from './powerBiLook';
import type {
  AggFn, Condition, FieldRef, FilterDef, Literal, Page, Projection, Report, Theme, Visual,
} from './types';

type Json = any; // PBIR JSON is schema-less here; shapes are validated by the mappers below.

/** Returns undefined for an unrecognised literal form. */
export function parseLiteralStrict(s: string): { value: Literal } | undefined {
  const t = s.trim();
  if (t === 'null') return { value: null };
  if (t === 'true') return { value: true };
  if (t === 'false') return { value: false };
  const dt = /^datetime'(.*)'$/.exec(t);
  if (dt) return { value: dt[1] };
  const str = /^'([\s\S]*)'$/.exec(t);
  if (str) return { value: str[1].replace(/''/g, "'") };
  const num = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[LDM]?$/.exec(t);
  if (num) return { value: Number(num[1]) };
  return undefined;
}

/** Unrecognised forms come back as the trimmed raw string; filter mapping uses the strict form and marks them unsupported. */
export function parseLiteral(s: string): Literal {
  const p = parseLiteralStrict(s);
  return p ? p.value : s.trim();
}

function unwrapLiteral(v: Json): Literal | undefined {
  const lit = v?.expr?.Literal?.Value ?? v?.solid?.color?.expr?.Literal?.Value;
  return typeof lit === 'string' ? parseLiteral(lit) : undefined;
}

export function objectProp(objs: Record<string, unknown>, obj: string, prop: string): Literal | undefined {
  const entry = (objs as Json)?.[obj]?.[0]?.properties?.[prop];
  return entry === undefined ? undefined : unwrapLiteral(entry);
}

/** Power BI's codes (QueryAggregateFunction in Microsoft's semanticQuery schema): 2 counts distinct values, 5 the values that are not blank. */
export const AGG_FNS: Record<number, AggFn> = { 0: 'sum', 1: 'avg', 2: 'distinctcount', 3: 'min', 4: 'max', 5: 'count', 6: 'median' };
const CMP: Record<number, '=' | '>' | '>=' | '<' | '<='> = { 0: '=', 1: '>', 2: '>=', 3: '<', 4: '<=' };

type Aliases = Record<string, string>;

/** Maps a PBIR field expression to a FieldRef; returns null when the shape is not recognized. */
export function parseField(f: Json, aliases: Aliases = {}): { ref: FieldRef; unsupported?: string } | null {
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
  if (p.active === true) out.active = true;
  if (!f) out.unsupported = Object.keys(p.field ?? {})[0] ?? 'field';
  else if (f.unsupported) out.unsupported = f.unsupported;
  return out;
}

class Unsupported extends Error {}

function litValue(e: Json): Literal {
  const v = e?.Literal?.Value;
  if (typeof v !== 'string') throw new Unsupported(Object.keys(e ?? {})[0] ?? 'literal');
  const parsed = parseLiteralStrict(v);
  if (!parsed) throw new Unsupported(`literal ${v}`);
  return parsed.value;
}

function sameField(a: FieldRef, b: FieldRef): boolean {
  return a.kind === b.kind && a.table.toLowerCase() === b.table.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase();
}

function requireField(e: Json, target: FieldRef, aliases: Aliases, what: string): void {
  const f = parseField(e, aliases);
  if (!f || f.unsupported || !sameField(f.ref, target)) throw new Unsupported(`${what} field mismatch`);
}

function parseCondition(c: Json, target: FieldRef, aliases: Aliases, subqueries: Record<string, Json>): Condition {
  if (c?.Comparison) {
    requireField(c.Comparison.Left, target, aliases, 'Comparison');
    const cmp = CMP[c.Comparison.ComparisonKind];
    if (!cmp) throw new Unsupported(`Comparison.ComparisonKind=${c.Comparison.ComparisonKind}`);
    return { op: 'cmp', cmp, value: litValue(c.Comparison.Right) };
  }
  if (c?.In) {
    const tableSrc = c.In.Table?.SourceRef?.Source;
    if (c.In.Expressions?.length !== 1) throw new Unsupported('In');
    requireField(c.In.Expressions[0], target, aliases, 'In');
    if (tableSrc !== undefined && subqueries[tableSrc]) return parseTopN(subqueries[tableSrc], aliases);
    if (!Array.isArray(c.In.Values)) throw new Unsupported('In');
    return { op: 'in', values: c.In.Values.map((row: Json[]) => litValue(row[0])) };
  }
  if (c?.Not) return { op: 'not', of: parseCondition(c.Not.Expression, target, aliases, subqueries) };
  for (const key of ['And', 'Or'] as const) {
    if (c?.[key]) {
      return {
        op: key === 'And' ? 'and' : 'or',
        left: parseCondition(c[key].Left, target, aliases, subqueries),
        right: parseCondition(c[key].Right, target, aliases, subqueries),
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
  if (query?.Query?.Where?.length) throw new Unsupported('TopN with filter');
  const by = parseField(order?.Expression, innerAliases);
  if (typeof top !== 'number' || !by || by.unsupported || (order.Direction !== 1 && order.Direction !== 2)) throw new Unsupported('TopN');
  return { op: 'topn', n: top, by: by.ref, dir: order.Direction === 2 ? 'top' : 'bottom' };
}

function parseFilter(f: Json): FilterDef {
  const field = parseField(f.field);
  const name = String(f.name ?? '');
  if (!field) {
    return { name, field: PLACEHOLDER, condition: null, unsupported: Object.keys(f.field ?? {})[0] ?? 'field' };
  }
  const def: FilterDef = { name, field: field.ref, condition: null };
  if (field.unsupported) {
    def.unsupported = field.unsupported;
    return def;
  }
  const q = f.filter;
  if (!q) return def;
  try {
    const aliases: Aliases = {};
    const subqueries: Record<string, Json> = {};
    for (const s of q.From ?? []) {
      if (s.Entity) aliases[s.Name] = s.Entity;
      else if (s.Expression?.Subquery) subqueries[s.Name] = s.Expression.Subquery;
    }
    const conds: Condition[] = (q.Where ?? []).map((w: Json) => parseCondition(w.Condition, field.ref, aliases, subqueries));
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
  // A filter card on something we can't name, with nothing chosen in it, filters nothing.
  return (cfg?.filters ?? []).filter((f: Json) => f.filter || parseField(f.field)).map(parseFilter);
}

function parseVisual(v: Json): Visual {
  const roles: Record<string, Projection[]> = {};
  const qs = v.visual?.query?.queryState ?? {};
  for (const [role, def] of Object.entries<Json>(qs)) roles[role] = (def.projections ?? []).map(parseProjection);
  const sort: Visual['sort'] = [];
  let unsupported: string | undefined;
  for (const s of v.visual?.query?.sortDefinition?.sort ?? []) {
    const f = parseField(s.field);
    if (!f || f.unsupported) {
      unsupported ??= `sort field ${f?.unsupported ?? Object.keys(s.field ?? {})[0] ?? 'unknown'}`;
      continue;
    }
    sort.push({ field: f.ref, dir: s.direction === 'Descending' ? 'desc' : 'asc' });
  }
  const p = v.position ?? {};
  const sync = v.visual?.syncGroup;
  const syncGroup = sync?.filterChanges === true && typeof sync.groupName === 'string' ? sync.groupName : undefined;
  return {
    name: v.name,
    // A visual group is a container with no visual of its own: it is drawn as nothing.
    type: v.visual?.visualType ?? (v.visualGroup ? 'visualGroup' : ''),
    x: p.x ?? 0, y: p.y ?? 0, z: p.z ?? 0, width: p.width ?? 0, height: p.height ?? 0,
    roles,
    sort,
    filters: parseFilters(v.filterConfig),
    objects: v.visual?.objects ?? {},
    vcObjects: v.visual?.visualContainerObjects ?? {},
    raw: v,
    ...(syncGroup !== undefined ? { syncGroup } : {}),
    ...(typeof v.parentGroupName === 'string' ? { parentGroupName: v.parentGroupName } : {}),
    ...(unsupported ? { unsupported } : {}),
  };
}

export const SAVED_SLICER_SELECTION = 'saved slicer selection';

/**
 * A slicer's saved selection (`objects.general[0].properties.filter.filter`): its `in` list, undefined when none is
 * saved, or the reason it cannot be mapped (anything but one plain `in` list on the slicer's own field).
 */
function savedSelection(v: Visual): { values: Literal[] } | { range: Condition } | { reason: string } | undefined {
  const q = (v.objects as Json)?.general?.[0]?.properties?.filter?.filter;
  if (q === undefined) return undefined;
  const ps = v.roles.Values ?? [];
  if (ps.length !== 1 || ps[0].unsupported) return { reason: 'slicer field' };
  try {
    const aliases: Aliases = {};
    for (const s of q?.From ?? []) if (s.Entity) aliases[s.Name] = s.Entity;
    const where: Json[] = q?.Where ?? [];
    if (where.length === 0) return undefined;
    if (where.length !== 1) return { reason: 'several conditions' };
    const c = parseCondition(where[0].Condition, ps[0].field, aliases, {});
    if (c.op === 'in') return { values: c.values };
    return ['Between', 'Before', 'After'].includes(String(objectProp(v.objects, 'data', 'mode'))) && isRange(c) ? { range: c } : { reason: c.op };
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e;
    return { reason: e.message };
  }
}

/**
 * Applies saved slicer selections: a mappable one is kept on the slicer (the initial interaction state uses it); an
 * unmappable one makes the slicer and every data visual on its page, and on the pages of its sync group,
 * Unsupported, since their numbers depend on a selection we cannot apply.
 */
function applySavedSelections(pages: Page[]): void {
  for (const page of pages) {
    for (const v of page.visuals) {
      if (!isSlicer(v.type)) continue;
      const r = savedSelection(v);
      if (r === undefined) continue;
      if ('values' in r) {
        v.savedSelection = r.values;
        continue;
      }
      if ('range' in r) {
        v.savedRange = r.range;
        continue;
      }
      v.unsupported ??= `${SAVED_SLICER_SELECTION}: ${r.reason}`;
      const affected = pages.filter((p) => p === page
        || (v.syncGroup !== undefined && p.visuals.some((x) => isSlicer(x.type) && x.syncGroup === v.syncGroup)));
      for (const p of affected) {
        for (const x of p.visuals) if (x.type !== 'textbox' && x.type !== 'visualGroup') x.unsupported ??= SAVED_SLICER_SELECTION;
      }
    }
  }
}

async function readJson(files: ProjectFiles, path: string): Promise<Json> {
  return JSON.parse(await files.readText(path));
}

async function tryReadJson(files: ProjectFiles, path: string): Promise<Json | undefined> {
  return files.list().includes(path) ? readJson(files, path) : undefined;
}

/** A custom theme changes single settings of the base theme's styles: visual type, style, card. */
function stylesOver(base: Json, custom: Json, depth = 0): Json {
  if (depth === 3 || !base || !custom) return Array.isArray(base) && Array.isArray(custom) ? [{ ...base[0], ...custom[0] }, ...custom.slice(1)] : custom ?? base;
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(custom)])].map((k) => [k, stylesOver(base[k], custom[k], depth + 1)]));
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
  const raw = { ...base, ...custom, textClasses, ...(base.visualStyles || custom.visualStyles ? { visualStyles: stylesOver(base.visualStyles, custom.visualStyles) } : {}) };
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

  const theme = await loadTheme(files, reportDir, report);
  const pages: Page[] = [];
  for (const name of pageNames) {
    const dir = `${def}/pages/${name}`;
    const page = await readJson(files, `${dir}/page.json`);
    const visualPaths = all.filter((p) => p.startsWith(`${dir}/visuals/`) && p.endsWith('/visual.json')).sort();
    const visuals: Visual[] = [];
    for (const vp of visualPaths) visuals.push(parseVisual(await readJson(files, vp)));
    const background = pageBehind(page.objects, theme);
    pages.push({
      name: page.name ?? name,
      displayName: page.displayName ?? name,
      width: page.width ?? 1280,
      height: page.height ?? 720,
      visuals,
      filters: parseFilters(page.filterConfig),
      ...(background ? { background } : {}),
      ...(Array.isArray(page.visualInteractions) && page.visualInteractions.length
        ? {
          visualInteractions: page.visualInteractions.map((i: Json) => ({
            source: String(i?.source ?? ''), target: String(i?.target ?? ''), type: String(i?.type ?? ''),
          })),
        }
        : {}),
    });
  }
  applyPowerBiLook(pages, theme, report.settings?.useDefaultAggregateDisplayName === true);
  applySavedSelections(pages);
  return { pages, filters: parseFilters(report.filterConfig), theme };
}
