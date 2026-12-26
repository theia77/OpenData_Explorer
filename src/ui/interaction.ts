import type { Drill } from '../query/drill';
import type { Restore } from '../builder/bookmarks';
import { isSlicer } from '../builder/roles';
import { slicerKey, slicerOfKey } from '../query/slicer';
import type { InteractionState } from '../query/visualQuery';
import type { Condition, FieldRef, Literal, Report } from '../report/types';

/** What the report's visuals and panes ask of the interaction state. */
export type InteractionAction =
  /** A slicer's new selection; an empty array means "All". Shared with the slicers of its sync group. */
  | { type: 'slicer'; visual: string; values: Literal[] }
  /** A data point clicked in a chart: the same single value again clears; `additive` (Ctrl-click) toggles it in the selection. */
  | { type: 'highlight'; source: string; field: FieldRef; value: Literal; additive: boolean }
  | { type: 'clearHighlight' }
  /** Replaces a report, page or visual filter's condition by filter name, or a slicer's range (slicerKey); null clears it. */
  | { type: 'filter'; name: string; condition: Condition | null }
  /** Forgets the condition picked for a filter that is gone or now means something else; its own condition applies. */
  | { type: 'forgetFilter'; name: string }
  /** Shows another axis field of a chart (see src/query/drill.ts); null goes back to where the report starts. */
  | { type: 'drill'; visual: string; to: Drill | null }
  /** A slicer's change on a page with an Apply button: shown in the slicer, and waiting. */
  | { type: 'draft'; of: Extract<InteractionAction, { type: 'slicer' | 'filter' }> }
  | { type: 'applyDraft' }
  | { type: 'dropDraft' }
  /** Brings back what a bookmark holds. */
  | ({ type: 'restore' } & Restore)
  /** The report changed: which slicers share their selection is read again. */
  | { type: 'sync'; report: Report }
  /** The current page changed; a highlight belongs to its page and is cleared. */
  | { type: 'page'; name: string };

/** A literal as a lookup key: text ignores case, as text groups and filters do (Ruling R12). */
export const literalKey = (v: Literal): Literal => (typeof v === 'string' ? v.toLowerCase() : v);
/** Literal equality with text compared case-insensitively. */
export const sameLiteral = (a: Literal, b: Literal) => literalKey(a) === literalKey(b);

const fieldKey = (f: FieldRef) => `${f.kind === 'aggregation' ? f.fn : f.kind}|${f.table.toLowerCase()}|${f.name.toLowerCase()}`;

/**
 * Slicers that share a selection: same sync group name (one that syncs filters) and the same field, across pages.
 * A slicer alone in its group gets no entry.
 */
function syncPeers(report: Report): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const page of report.pages) {
    for (const v of page.visuals) {
      const ps = v.roles.Values ?? [];
      if (!isSlicer(v.type) || v.syncGroup === undefined || ps.length !== 1) continue;
      const key = `${v.syncGroup}\u0000${fieldKey(ps[0].field)}`;
      groups.set(key, [...(groups.get(key) ?? []), v.name]);
    }
  }
  const peers = new Map<string, string[]>();
  for (const names of groups.values()) if (names.length > 1) for (const n of names) peers.set(n, names);
  return peers;
}

/**
 * The state of a freshly opened report; with the report, slicers start from their saved selections and slicers in
 * the same sync group share their selection.
 */
export function emptyInteractionState(report?: Report): InteractionState {
  const slicers = new Map<string, Literal[]>();
  const filterOverrides = new Map<string, Condition | null>();
  for (const page of report?.pages ?? []) {
    for (const v of page.visuals) {
      if (!isSlicer(v.type)) continue;
      if (v.savedSelection) slicers.set(v.name, v.savedSelection);
      if (v.savedRange) filterOverrides.set(slicerKey(v.name), v.savedRange);
    }
  }
  return { slicers, filterOverrides, ...(report ? { syncPeers: syncPeers(report) } : {}) };
}

const withoutDraft = ({ draft: _, ...s }: InteractionState): InteractionState => s;

/** The slicers of each group again; one that has just joined takes over what the others have picked. */
function resync(s: InteractionState, report: Report): InteractionState {
  const peers = syncPeers(report);
  const text = (m: Map<string, string[]> | undefined) => JSON.stringify([...(m ?? [])]);
  if (text(peers) === text(s.syncPeers)) return s;
  const slicers = new Map(s.slicers);
  const filterOverrides = new Map(s.filterOverrides);
  const picked = (n: string) => (slicers.get(n)?.length ?? 0) > 0 || (filterOverrides.get(slicerKey(n)) ?? null) !== null;
  for (const names of new Set(peers.values())) {
    const from = names.find((n) => s.syncPeers?.has(n)) ?? names.find(picked);
    if (from === undefined) continue;
    for (const n of names) {
      slicers.set(n, slicers.get(from) ?? []);
      if (filterOverrides.has(slicerKey(from))) filterOverrides.set(slicerKey(n), filterOverrides.get(slicerKey(from))!);
      else filterOverrides.delete(slicerKey(n));
    }
  }
  return { ...s, slicers, filterOverrides, syncPeers: peers };
}

function withoutHighlight(s: InteractionState): InteractionState {
  if (!s.highlight) return s;
  const { highlight: _, ...rest } = s;
  return rest;
}

export function reduceInteraction(s: InteractionState, a: InteractionAction): InteractionState {
  switch (a.type) {
    case 'slicer': {
      const slicers = new Map(s.slicers);
      for (const name of s.syncPeers?.get(a.visual) ?? [a.visual]) slicers.set(name, a.values);
      return { ...s, slicers };
    }
    case 'highlight': {
      const h = s.highlight;
      const same = h !== undefined && h.source === a.source && fieldKey(h.field) === fieldKey(a.field);
      let values: Literal[];
      if (!same) values = [a.value];
      else if (a.additive) {
        values = h.values.some((v) => sameLiteral(v, a.value))
          ? h.values.filter((v) => !sameLiteral(v, a.value)) : [...h.values, a.value];
      } else values = h.values.length === 1 && sameLiteral(h.values[0], a.value) ? [] : [a.value];
      if (values.length === 0) return withoutHighlight(s);
      return { ...s, highlight: { source: a.source, field: a.field, values } };
    }
    case 'clearHighlight':
      return withoutHighlight(s);
    case 'page':
      return withoutDraft(withoutHighlight(s));
    case 'draft': {
      const d = { slicers: new Map(s.draft?.slicers), filters: new Map(s.draft?.filters) };
      const peers = (name: string) => s.syncPeers?.get(name) ?? [name];
      if (a.of.type === 'slicer') for (const n of peers(a.of.visual)) d.slicers.set(n, a.of.values);
      else for (const n of peers(slicerOfKey(a.of.name) ?? a.of.name)) d.filters.set(slicerKey(n), a.of.condition);
      return { ...s, draft: d };
    }
    case 'applyDraft':
      return s.draft ? { ...withoutDraft(s), slicers: new Map([...s.slicers, ...s.draft.slicers]), filterOverrides: new Map([...s.filterOverrides, ...s.draft.filters]) } : s;
    case 'dropDraft':
      return s.draft ? withoutDraft(s) : s;
    case 'restore': {
      const filterOverrides = new Map(s.filterOverrides);
      for (const [name, c] of a.filters) if (c === undefined) filterOverrides.delete(name); else filterOverrides.set(name, c);
      const drill = new Map(s.drill);
      for (const [v, to] of a.drill) if (to) drill.set(v, to); else drill.delete(v);
      return { ...withoutDraft(withoutHighlight(s)), slicers: new Map([...s.slicers, ...a.slicers]), filterOverrides, drill };
    }
    case 'sync':
      return resync(s, a.report);
    case 'filter': {
      const filterOverrides = new Map(s.filterOverrides);
      const slicer = slicerOfKey(a.name);
      // A slicer's range is shared with its sync group, as its selection is.
      const names = slicer === undefined ? [a.name] : (s.syncPeers?.get(slicer) ?? [slicer]).map(slicerKey);
      for (const name of names) filterOverrides.set(name, a.condition);
      return { ...s, filterOverrides };
    }
    case 'drill': {
      const drill = new Map(s.drill);
      if (a.to) drill.set(a.visual, a.to);
      else drill.delete(a.visual);
      // What was clicked in the chart is no longer on its axis.
      return { ...(s.highlight?.source === a.visual ? withoutHighlight(s) : s), drill };
    }
    case 'forgetFilter': {
      if (!s.filterOverrides.has(a.name)) return s;
      const filterOverrides = new Map(s.filterOverrides);
      filterOverrides.delete(a.name);
      return { ...s, filterOverrides };
    }
  }
}
