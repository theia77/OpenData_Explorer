import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, importCsv, importRows, SNAPSHOT_NOTE, type Dataset } from '../../src/data/dataset';
import { appendPlan, appendTables, JOIN_KINDS, mergePlan, mergeTables, previewMerge, type MergeSpec } from '../../src/data/combine';
import { createNodeEngine } from '../helpers/nodeEngine';

let engine: Engine;
let ds: Dataset;
const enc = (s: string) => new TextEncoder().encode(s);

beforeAll(async () => {
  engine = await createNodeEngine();
  ds = createDataset(engine);
  // Keys: 1 matches twice, 2 once, 3 never; customer 9 has no orders; a blank key on each side.
  await importRows(ds, 'orders', 'orders.xlsx', [
    { name: 'id', type: 'int64' }, { name: 'cust', type: 'int64' }, { name: 'amount', type: 'decimal' },
  ], [[10, 1, 5.25], [11, 2, 7], [12, 1, 1.5], [13, 3, 2], [14, null, 4]], []);
  await importRows(ds, 'customers', 'customers.xlsx', [
    { name: 'cust', type: 'int64' }, { name: 'name', type: 'string' }, { name: 'id', type: 'string' },
  ], [[1, 'Ann', 'A'], [2, 'Bob', 'B'], [9, 'Zed', 'Z'], [null, 'Nobody', 'N']], []);
  await importRows(ds, 'regions', 'regions.xlsx', [{ name: 'code', type: 'string' }, { name: 'n', type: 'double' }], [['a', 1.5], ['A', 2]], []);
  await importCsv(ds, 'budget.csv', enc('cust,amount,when,flag\n1,10.5,2024-01-02 00:00:00,true\n5,3,2024-03-04 05:06:07,false\n'));
});
afterAll(async () => { await engine.close(); });

const rows = (table: string) => engine.query(`SELECT * FROM "${table}" ORDER BY rowid`);
const typesOf = (table: string) => Object.fromEntries(ds.tables.find((t) => t.name === table)!.columns.map((c) => [c.name, c.type]));
const spec = (kind: MergeSpec['kind'], name: string): MergeSpec => ({ left: 'orders', leftKeys: ['cust'], right: 'customers', rightKeys: ['cust'], kind, name });
const merged = async (s: MergeSpec) => {
  const r = await mergeTables(ds, s);
  if (!r.ok) throw new Error(r.reason);
  return r.table;
};

test('leftOuterKeepsEveryFirstRowAndRepeatsItForEachMatch', async () => {
  const t = await merged(spec('leftOuter', 'm left'));
  expect(t.columns.map((c) => c.name)).toEqual(['id', 'cust', 'amount', 'customers.cust', 'name', 'customers.id']);
  expect(typesOf('m left')).toEqual({ id: 'int64', cust: 'int64', amount: 'decimal', 'customers.cust': 'int64', name: 'string', 'customers.id': 'string' });
  expect((await rows('m left')).map((r) => [r.id, r.name])).toEqual([[10, 'Ann'], [11, 'Bob'], [12, 'Ann'], [13, null], [14, 'Nobody']]);
  expect((await rows('m left'))[0]).toEqual({ id: 10, cust: 1, amount: 5.25, 'customers.cust': 1, name: 'Ann', 'customers.id': 'A' });
  expect(t.source).toBe('Merge of orders and customers (left outer)');
  expect(t.notes).toContain(SNAPSHOT_NOTE);
  expect(t.notes.join(' ')).toMatch(/customers\.cust, customers\.id/);
});

test('everyJoinKindGivesTheRowsItNames', async () => {
  const ids = async (kind: MergeSpec['kind']) => {
    const t = await merged(spec(kind, `m ${kind}`));
    return (await rows(t.name)).map((r) => [r.id ?? null, r.name ?? null]);
  };
  expect(await ids('inner')).toEqual([[10, 'Ann'], [11, 'Bob'], [12, 'Ann'], [14, 'Nobody']]);
  expect(await ids('rightOuter')).toEqual([[10, 'Ann'], [11, 'Bob'], [12, 'Ann'], [14, 'Nobody'], [null, 'Zed']]);
  expect(await ids('fullOuter')).toEqual([[10, 'Ann'], [11, 'Bob'], [12, 'Ann'], [13, null], [14, 'Nobody'], [null, 'Zed']]);
  // Anti joins keep one side's columns only.
  const la = await merged(spec('leftAnti', 'm la'));
  expect(la.columns.map((c) => c.name)).toEqual(['id', 'cust', 'amount']);
  expect(await rows('m la')).toEqual([{ id: 13, cust: 3, amount: 2 }]);
  const ra = await merged(spec('rightAnti', 'm ra'));
  expect(ra.columns.map((c) => c.name)).toEqual(['cust', 'name', 'id']);
  expect(await rows('m ra')).toEqual([{ cust: 9, name: 'Zed', id: 'Z' }]);
  expect(JOIN_KINDS.map((k) => k.kind)).toEqual(['leftOuter', 'rightOuter', 'fullOuter', 'inner', 'leftAnti', 'rightAnti']);
});

test('previewCountsTheRowsAndTheFirstTablesMatches', async () => {
  const p = await previewMerge(ds, spec('leftOuter', 'preview'));
  expect(p).toEqual({ ok: true, rows: 5, matched: 4, total: 5 });
  expect(await previewMerge(ds, spec('inner', 'preview'))).toEqual({ ok: true, rows: 4, matched: 4, total: 5 });
  expect(await previewMerge(ds, spec('rightAnti', 'preview'))).toEqual({ ok: true, rows: 1, matched: 4, total: 5 });
});

test('mergesOnSeveralKeysAndMatchesTextExactly', async () => {
  await importRows(ds, 'sales2', 's.xlsx', [{ name: 'code', type: 'string' }, { name: 'year', type: 'int64' }, { name: 'v', type: 'int64' }],
    [['a', 2024, 1], ['A', 2024, 2], ['a', 2025, 3]], []);
  await importRows(ds, 'targets', 't.xlsx', [{ name: 'Code', type: 'string' }, { name: 'Year', type: 'double' }, { name: 'goal', type: 'int64' }],
    [['a', 2024, 100], ['A', 2025, 200]], []);
  await merged({ left: 'sales2', leftKeys: ['code', 'year'], right: 'targets', rightKeys: ['Code', 'Year'], kind: 'leftOuter', name: 'two keys' });
  expect((await rows('two keys')).map((r) => [r.v, r.goal])).toEqual([[1, 100], [2, null], [3, null]]);
  // Code and Year collide with code and year ignoring case.
  expect(typesOf('two keys')).toEqual({ code: 'string', year: 'int64', v: 'int64', 'targets.Code': 'string', 'targets.Year': 'double', goal: 'int64' });
});

test('aTableMergedWithItselfAndRepeatedPrefixesStayUnique', async () => {
  await merged({ left: 'regions', leftKeys: ['code'], right: 'regions', rightKeys: ['code'], kind: 'inner', name: 'self' });
  expect(typesOf('self')).toEqual({ code: 'string', n: 'double', 'regions.code': 'string', 'regions.n': 'double' });
  expect(await rows('self')).toEqual([{ code: 'a', n: 1.5, 'regions.code': 'a', 'regions.n': 1.5 }, { code: 'A', n: 2, 'regions.code': 'A', 'regions.n': 2 }]);
  await merged({ left: 'self', leftKeys: ['code'], right: 'regions', rightKeys: ['code'], kind: 'inner', name: 'self again' });
  expect(Object.keys(typesOf('self again'))).toEqual(['code', 'n', 'regions.code', 'regions.n', 'regions.code (2)', 'regions.n (2)']);
});

test('refusesMergesThatCantBeDoneFaithfully', () => {
  const reason = (s: Partial<MergeSpec>) => {
    const p = mergePlan(ds, { ...spec('inner', 'x'), ...s });
    if (p.ok) throw new Error('planned');
    return p.reason;
  };
  expect(reason({ leftKeys: [], rightKeys: [] })).toMatch(/key column/);
  expect(reason({ leftKeys: ['cust', 'id'], rightKeys: ['cust'] })).toMatch(/same number/);
  expect(reason({ leftKeys: ['nope'] })).toMatch(/orders has no column nope/);
  expect(reason({ right: 'nope' })).toMatch(/No table named nope/);
  expect(reason({ leftKeys: ['id'], rightKeys: ['id'] })).toMatch(/orders\[id\] is Whole number but customers\[id\] is Text/);
  expect(reason({ leftKeys: ['cust', 'cust'], rightKeys: ['cust', 'name'] })).toMatch(/twice/);
  expect(reason({ name: 'Orders' })).toMatch(/already exists/);
  expect(mergePlan(ds, { ...spec('inner', 'x'), leftKeys: ['amount'], rightKeys: ['cust'] }).ok).toBe(true); // numbers match numbers
});

test('appendStacksTablesByColumnNameInOrder', async () => {
  await importRows(ds, 'jan', 'j.xlsx', [{ name: 'Region', type: 'string' }, { name: 'units', type: 'int64' }], [['N', 1], ['S', 2]], []);
  await importRows(ds, 'feb', 'f.xlsx', [{ name: 'units', type: 'int64' }, { name: 'region', type: 'string' }, { name: 'note', type: 'string' }], [[3, 'N', 'late']], []);
  const r = await appendTables(ds, { tables: ['jan', 'feb', 'jan'], name: 'months' });
  if (!r.ok) throw new Error(r.reason);
  expect(r.table.columns).toEqual([{ name: 'Region', type: 'string' }, { name: 'units', type: 'int64' }, { name: 'note', type: 'string' }]);
  expect(await rows('months')).toEqual([
    { Region: 'N', units: 1, note: null }, { Region: 'S', units: 2, note: null }, { Region: 'N', units: 3, note: 'late' },
    { Region: 'N', units: 1, note: null }, { Region: 'S', units: 2, note: null },
  ]);
  expect(r.table.source).toBe('Append of jan, feb and jan');
  expect(r.table.notes).toContain(SNAPSHOT_NOTE);
});

test('appendWidensNumbersExactlyAndTurnsOtherConflictsIntoTextWithANote', async () => {
  // orders: id int64, cust int64, amount decimal. budget: cust int64, amount double, when dateTime, flag boolean.
  const plan = await appendPlan(ds, { tables: ['orders', 'budget'], name: 'mixed' });
  if (!plan.ok) throw new Error(plan.reason);
  expect(plan.columns).toEqual([
    { name: 'id', type: 'int64' }, { name: 'cust', type: 'int64' }, { name: 'amount', type: 'string' },
    { name: 'when', type: 'dateTime' }, { name: 'flag', type: 'boolean' },
  ]);
  expect(plan.notes).toEqual(['amount is Text: it is Fixed decimal number in orders and Decimal number in budget.']);
  const r = await appendTables(ds, { tables: ['orders', 'budget'], name: 'mixed' });
  if (!r.ok) throw new Error(r.reason);
  expect((await rows('mixed')).map((x) => x.amount)).toEqual(['5.25', '7', '1.5', '2', '4', '10.5', '3']);

  await importRows(ds, 'ints', 'i.xlsx', [{ name: 'v', type: 'int64' }, { name: 'w', type: 'int64' }, { name: 'd', type: 'dateTime' }, { name: 'b', type: 'boolean' }],
    [[1, 2, '2024-01-02T00:00:00', true]], []);
  await importRows(ds, 'reals', 'r.xlsx', [{ name: 'v', type: 'double' }, { name: 'w', type: 'decimal' }, { name: 'd', type: 'string' }, { name: 'b', type: 'string' }],
    [[0.5, 1.25, 'soon', 'maybe']], []);
  const w = await appendTables(ds, { tables: ['ints', 'reals'], name: 'widened' });
  if (!w.ok) throw new Error(w.reason);
  expect(w.table.columns).toEqual([{ name: 'v', type: 'double' }, { name: 'w', type: 'decimal' }, { name: 'd', type: 'string' }, { name: 'b', type: 'string' }]);
  expect(await rows('widened')).toEqual([{ v: 1, w: 2, d: '2024-01-02', b: 'True' }, { v: 0.5, w: 1.25, d: 'soon', b: 'maybe' }]);
});

test('appendRefusesFewerThanTwoTablesAndWholeNumbersTooBigForFixedDecimal', async () => {
  const one = await appendPlan(ds, { tables: ['orders'], name: 'x' });
  expect(one.ok ? '' : one.reason).toMatch(/two or more/);
  await importRows(ds, 'bigints', 'b.xlsx', [{ name: 'w', type: 'int64' }], [[9_000_000_000_000_000]], []);
  const p = await appendPlan(ds, { tables: ['bigints', 'reals'], name: 'x' });
  if (!p.ok) throw new Error(p.reason);
  expect(p.columns.find((c) => c.name === 'w')!.type).toBe('string');
  expect(p.notes.join(' ')).toMatch(/w is Text/);
});
