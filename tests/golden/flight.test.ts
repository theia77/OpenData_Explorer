import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SqlEvaluator, type QueryResult } from '../../src/dax/evaluator';
import { findMeasure } from '../../src/model/load';
import type { Model } from '../../src/model/types';
import { objectProp } from '../../src/report/load';
import type { Literal, Page, Report, Visual } from '../../src/report/types';
import { buildVisualQuery, type InteractionState, type RoleItem } from '../../src/query/visualQuery';
import { displayUnitFromPbi, formatValue, formatWithUnits, type Grouping } from '../../src/format/format';
import { emptyInteractionState, reduceInteraction, type InteractionAction } from '../../src/ui/interaction';
import {
  AIRLINE_TABLE, CARDS, CHARTS, SLICER_SPOT_CHECK, hasFlightCsv, loadReferenceIntoEngine, type LoadDiagnostics,
} from './flight.golden';

const GROUPING: Grouping = 'indian';
const noState = (): InteractionState => ({ slicers: new Map(), filterOverrides: new Map() });

// Per-visual display formatting, as Power BI applies it (Task 14 implements the same rules in the UI).
const formatStringOf = (model: Model, item: RoleItem): string | undefined =>
  item.field.kind === 'measure' ? findMeasure(model, item.field.name, item.field.table)?.formatString : undefined;

/** A value as the visual's `labels` object displays it: labelDisplayUnits (default auto) and labelPrecision. */
function labelText(v: Literal, visual: Visual, model: Model, item: RoleItem, scaleMax: number): string {
  if (typeof v !== 'number') return formatValue(v, formatStringOf(model, item), GROUPING);
  const units = objectProp(visual.objects, 'labels', 'labelDisplayUnits');
  const precision = objectProp(visual.objects, 'labels', 'labelPrecision');
  return formatWithUnits(
    v, formatStringOf(model, item), displayUnitFromPbi(typeof units === 'number' ? units : undefined),
    typeof precision === 'number' ? precision : undefined, GROUPING, scaleMax,
  );
}

describe.skipIf(!hasFlightCsv)('golden: the reference report on the full CSV', () => {
  let ref: Awaited<ReturnType<typeof loadReferenceIntoEngine>>;
  let report: Report;
  let model: Model;
  const timings: [string, number][] = [];

  beforeAll(async () => {
    ref = await loadReferenceIntoEngine();
    ({ report, model } = ref);
  }, 120_000);
  afterAll(async () => {
    if (!ref) return;
    const d: LoadDiagnostics = ref.diagnostics;
    console.log(`load ${d.loadMs.toFixed(0)} ms; cast failures ${JSON.stringify(d.castFailures)}; `
      + `calculated failures ${JSON.stringify(d.calculatedFailures)}`);
    console.log(timings.map(([v, ms]) => `${v} ${ms.toFixed(0)} ms`).join('; '));
    await ref.engine.close();
  });

  const page = (name: string): Page => report.pages.find((p) => p.name === name)!;

  async function run(pageName: string, visualName: string, state = noState()) {
    const p = page(pageName);
    const visual = p.visuals.find((v) => v.name === visualName)!;
    const spec = buildVisualQuery(report, p, visual, model, state);
    if (spec === null || 'unsupported' in spec) throw new Error(`${visualName}: ${JSON.stringify(spec)}`);
    const start = performance.now();
    const result = await new SqlEvaluator(ref.engine, model).evaluate(spec.query);
    timings.push([visualName, performance.now() - start]);
    if ('unsupported' in result) throw new Error(`${visualName}: ${result.reason}`);
    return { visual, spec, result: result as QueryResult };
  }

  async function cardText(pageName: string, visualName: string, state = noState()): Promise<string> {
    const { visual, spec, result } = await run(pageName, visualName, state);
    const item = spec.roles.Values[0];
    expect(result.rows).toHaveLength(1);
    const v = result.rows[0][item.key];
    return labelText(v, visual, model, item, typeof v === 'number' ? Math.abs(v) : 0);
  }

  test('loadsWithoutFailures', () => {
    expect(ref.diagnostics.calculatedFailures).toEqual([]);
    expect(ref.diagnostics.castFailures).toEqual({ flights_dec2015_clean: [] });
    expect(model.unsupported).toEqual([]);
  });

  for (const [pageName, cards] of Object.entries(CARDS)) {
    test(`cards on ${pageName}`, async () => {
      const got: Record<string, string> = {};
      for (const name of Object.keys(cards)) got[name] = await cardText(pageName, name);
      expect(got).toEqual(cards);
    }, 60_000);
  }

  for (const [pageName, charts] of Object.entries(CHARTS)) {
    for (const [name, expected] of Object.entries(charts)) {
      test(`chart ${name}`, async () => {
        const { visual, spec, result } = await run(pageName, name);
        const cat = spec.roles.Category[0];
        const y = spec.roles.Y[0];
        const scaleMax = Math.max(...result.rows.map((r) => Math.abs(Number(r[y.key] ?? 0))));
        const got = result.rows.map((r) => [
          formatValue(r[cat.key], undefined, GROUPING), labelText(r[y.key], visual, model, y, scaleMax),
        ]);
        expect(got).toEqual(expected);
      }, 60_000);
    }
  }

  test('table aa_airline_table', async () => {
    const { spec, result } = await run('airlines_airports', 'aa_airline_table');
    const cols = spec.roles.Values;
    const cell = (row: Record<string, Literal>, c: RoleItem) => formatValue(row[c.key] ?? null, formatStringOf(model, c), GROUPING);
    expect(cols.map((c) => c.displayName)).toEqual(AIRLINE_TABLE.header);
    expect(result.rows.map((r) => cols.map((c) => cell(r, c)))).toEqual(AIRLINE_TABLE.rows);
    expect(result.totals).toBeDefined();
    // The totals row has no value for the grouping column; Power BI labels it "Total".
    expect(['Total', ...cols.slice(1).map((c) => cell(result.totals!, c))]).toEqual(AIRLINE_TABLE.total);
    expect(cell(result.totals!, cols[0])).toBe('');
  }, 60_000);

  test('goldenSlicerSpotCheck', async () => {
    const st = noState();
    st.slicers.set(SLICER_SPOT_CHECK.slicer, [SLICER_SPOT_CHECK.selection]);
    const got: Record<string, string> = {};
    for (const name of Object.keys(SLICER_SPOT_CHECK.cards)) got[name] = await cardText('overview', name, st);
    expect(got).toEqual(SLICER_SPOT_CHECK.cards);
  }, 60_000);

  // Brief Step 5 (Ruling R23): the interactions applied through the reducer, as the UI dispatches them.
  test('interactionSlicerDelta', async () => {
    const st = reduceInteraction(emptyInteractionState(report),
      { type: 'slicer', visual: 'overview_slicer_airline', values: ['Delta Air Lines Inc.'] });
    expect(await cardText('overview', 'overview_kpi_operated', st)).toBe('70,288');
    expect(await cardText('overview', 'overview_kpi_rate', st)).toBe('16.03%');
  }, 60_000);

  test('interactionLateAircraftHighlightAndClear', async () => {
    const click: InteractionAction = {
      type: 'highlight', source: 'overview_causes', field: { kind: 'column', table: 'Delay Causes', name: 'Cause' },
      value: 'Late Aircraft', additive: false,
    };
    const base = emptyInteractionState(report);
    const on = reduceInteraction(base, click);
    const off = reduceInteraction(on, click);
    expect(off.highlight).toBeUndefined();
    const p = page('overview');
    const filtersOf = (name: string, st: typeof base, ignoreHighlight = false) => {
      const spec = buildVisualQuery(report, p, p.visuals.find((v) => v.name === name)!, model, st, { ignoreHighlight });
      if (spec === null || 'unsupported' in spec) throw new Error(`${name}: ${JSON.stringify(spec)}`);
      return spec.query.filters.length;
    };
    for (const name of ['overview_airlines', 'overview_daily_trend', 'overview_kpi_rate']) {
      expect(filtersOf(name, on)).toBe(filtersOf(name, base) + 1);
      await run('overview', name, on); // the highlighted query evaluates
      expect(filtersOf(name, off)).toBe(filtersOf(name, base));
    }
    // A chart's base series ignores the highlight. Delay Causes is not related to the flights, so a card is unchanged.
    expect(filtersOf('overview_airlines', on, true)).toBe(filtersOf('overview_airlines', base));
    expect(await cardText('overview', 'overview_kpi_operated', on)).toBe(CARDS.overview.overview_kpi_operated);
  }, 60_000);

  test('everyVisualUnder3s', () => {
    expect(timings.filter(([, ms]) => ms > 3000)).toEqual([]);
  });
});
