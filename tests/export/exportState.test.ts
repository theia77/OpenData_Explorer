import { describe, expect, test, vi } from 'vitest';
import { csvSource, createExportTracker } from '../../src/ui/exportState';
import type { VisualData } from '../../src/ui/visuals/useVisualData';

describe('export tracker', () => {
  test('whenReady waits until every registered visual has stopped loading', async () => {
    const t = createExportTracker();
    t.report('a', { status: 'loading' });
    t.report('b', { status: 'loading' });
    const done = vi.fn();
    const p = t.whenReady().then(done);
    t.report('a', { status: 'unsupported', reason: 'x' });
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    t.report('b', { status: 'unsupported', reason: 'x' });
    await p;
    expect(done).toHaveBeenCalled();
  });

  test('whenReady resolves at once when nothing is loading, and unregistering counts as ready', async () => {
    const t = createExportTracker();
    await t.whenReady();
    t.report('a', { status: 'loading' });
    const p = t.whenReady();
    t.remove('a');
    await p;
  });
});

describe('csvSource', () => {
  const field = { kind: 'column', table: 'T', name: 'x' } as const;
  const ready = {
    status: 'ready', result: { rows: [{ k0: 'a', k1: 2 }] },
    spec: { query: {}, roles: { Category: [{ key: 'k0', field, displayName: 'Carrier' }], Y: [{ key: 'k1', field, displayName: 'Flights' }, { key: 'k0', field, displayName: 'dup' }] } },
  } as unknown as VisualData;
  test('columns from role items in order (no duplicates), rows from the shown result', () => {
    expect(csvSource(ready)).toEqual({
      columns: [{ key: 'k0', header: 'Carrier' }, { key: 'k1', header: 'Flights' }], rows: [{ k0: 'a', k1: 2 }],
    });
  });
  test('none for loading, unsupported, or no rows', () => {
    expect(csvSource({ status: 'loading' })).toBeUndefined();
    expect(csvSource({ status: 'unsupported', reason: 'r' })).toBeUndefined();
    expect(csvSource({ ...ready, result: { rows: [] } } as unknown as VisualData)).toBeUndefined();
  });
});
