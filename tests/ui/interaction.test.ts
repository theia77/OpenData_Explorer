import { describe, expect, test } from 'vitest';
import { loadReport } from '../../src/report/load';
import type { FieldRef, Report, Visual } from '../../src/report/types';
import type { InteractionState } from '../../src/query/visualQuery';
import { emptyInteractionState, reduceInteraction, type InteractionAction } from '../../src/ui/interaction';
import { fixtureFiles } from '../helpers/fixtureFiles';

const cause: FieldRef = { kind: 'column', table: 'Delay Causes', name: 'Cause' };
const airline: FieldRef = { kind: 'column', table: 'flights_dec2015_clean', name: 'AIRLINE_NAME' };
// The reference data checks (Delta → 70,288 / 16.03%, Late Aircraft highlight) run in tests/golden/flight.test.ts.
const run = (s: InteractionState, ...actions: InteractionAction[]) => actions.reduce(reduceInteraction, s);
const hl = (value: string, opts: { source?: string; field?: FieldRef; additive?: boolean } = {}): InteractionAction => ({
  type: 'highlight', source: opts.source ?? 'overview_causes', field: opts.field ?? cause, value, additive: opts.additive ?? false,
});

describe('reduceInteraction', () => {
  test('savedSlicerSelectionsSeedTheInitialState', () => {
    const slicer = { name: 'sl', type: 'slicer', savedSelection: ['A'], roles: {} } as unknown as Visual;
    const report = { pages: [{ name: 'p', visuals: [slicer] }], filters: [] } as unknown as Report;
    expect(emptyInteractionState(report).slicers.get('sl')).toEqual(['A']);
  });

  test('slicerSetsValues', () => {
    const s0 = emptyInteractionState();
    const s1 = reduceInteraction(s0, { type: 'slicer', visual: 'sl', values: ['A', 'B'] });
    expect(s1.slicers.get('sl')).toEqual(['A', 'B']);
    expect(s0.slicers.size).toBe(0); // the previous state is not mutated
    expect(run(s1, { type: 'slicer', visual: 'sl', values: [] }).slicers.get('sl')).toEqual([]);
  });

  test('highlightToggles', () => {
    const s1 = run(emptyInteractionState(), hl('Late Aircraft'));
    expect(s1.highlight).toEqual({ source: 'overview_causes', field: cause, values: ['Late Aircraft'] });
    expect(run(s1, hl('Late Aircraft')).highlight).toBeUndefined();
    expect(run(s1, hl('Weather')).highlight?.values).toEqual(['Weather']);
    expect(run(s1, { type: 'clearHighlight' }).highlight).toBeUndefined();
    // A different source or field replaces the selection.
    expect(run(s1, hl('Delta', { source: 'overview_airlines', field: airline })).highlight)
      .toEqual({ source: 'overview_airlines', field: airline, values: ['Delta'] });
  });

  test('additiveHighlight', () => {
    const s = run(emptyInteractionState(), hl('Late Aircraft'), hl('Weather', { additive: true }));
    expect(s.highlight?.values).toEqual(['Late Aircraft', 'Weather']);
    expect(run(s, hl('Late Aircraft', { additive: true })).highlight?.values).toEqual(['Weather']);
    expect(run(s, hl('Late Aircraft', { additive: true }), hl('Weather', { additive: true })).highlight).toBeUndefined();
    // Text values compare case-insensitively, as their groups do.
    expect(run(emptyInteractionState(), hl('Late Aircraft'), hl('LATE AIRCRAFT')).highlight).toBeUndefined();
    expect(run(s, hl('weather', { additive: true })).highlight?.values).toEqual(['Late Aircraft']);
    // A non-additive click on one of several selected values keeps only that one.
    expect(run(s, hl('Weather')).highlight?.values).toEqual(['Weather']);
  });

  test('pageChangeClearsHighlight', () => {
    const s = run(emptyInteractionState(), { type: 'slicer', visual: 'sl', values: ['A'] }, hl('Late Aircraft'));
    const after = run(s, { type: 'page', name: 'airlines_airports' });
    expect(after.highlight).toBeUndefined();
    expect(after.slicers.get('sl')).toEqual(['A']); // slicer selections persist across pages
  });

  test('filterOverride', () => {
    const cond = { op: 'cmp' as const, cmp: '>=' as const, value: 1000 };
    const s = run(emptyInteractionState(), { type: 'filter', name: 'f1', condition: cond });
    expect(s.filterOverrides.get('f1')).toEqual(cond);
    const cleared = run(s, { type: 'filter', name: 'f1', condition: null });
    expect(cleared.filterOverrides.has('f1')).toBe(true);
    expect(cleared.filterOverrides.get('f1')).toBeNull();
  });

  test('slicerSyncsAcrossPages', async () => {
    const report = await loadReport(await fixtureFiles('tests/fixtures/flight/Flight_Delay_Diagnostic.Report'), '');
    const s = run(emptyInteractionState(report), { type: 'slicer', visual: 'overview_slicer_airline', values: ['Delta Air Lines Inc.'] });
    for (const name of ['overview_slicer_airline', 'airlines_airports_slicer_airline', 'delay_propagation_slicer_airline']) {
      expect(s.slicers.get(name)).toEqual(['Delta Air Lines Inc.']);
    }
    expect(s.slicers.has('overview_slicer_airport')).toBe(false); // another group is untouched
    expect(run(s, { type: 'slicer', visual: 'delay_propagation_slicer_airline', values: [] }).slicers.get('overview_slicer_airline')).toEqual([]);

    // A slicer without a sync group (or one on another field) keeps only its own selection.
    const lone = { ...report.pages[0].visuals.find((v) => v.name === 'overview_slicer_airline')!, name: 'lone', syncGroup: undefined };
    const otherField: Visual = {
      ...lone, name: 'other', syncGroup: 'Airline',
      roles: { Values: [{ field: { kind: 'column', table: 'flights_dec2015_clean', name: 'AIRLINE' }, queryRef: 'x' }] },
    };
    const withLone: Report = { ...report, pages: [{ ...report.pages[0], visuals: [...report.pages[0].visuals, lone, otherField] }, ...report.pages.slice(1)] };
    const s2 = run(emptyInteractionState(withLone), { type: 'slicer', visual: 'lone', values: ['X'] });
    expect([...s2.slicers.keys()]).toEqual(['lone']);
    const s3 = run(emptyInteractionState(withLone), { type: 'slicer', visual: 'overview_slicer_airline', values: ['Y'] });
    expect(s3.slicers.has('other')).toBe(false);
    expect(s3.slicers.has('lone')).toBe(false);
  });
});
