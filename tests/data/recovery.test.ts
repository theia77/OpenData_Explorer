import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, importCsv } from '../../src/data/dataset';
import { addMeasure } from '../../src/data/measures';
import { openOdx, odxParts, savedSignature, TooManyValues, type SavedView } from '../../src/data/odx';
import { planUpdate, readCsvUpdate, updateTable } from '../../src/data/updateTable';
import { dropCopy, KEEP_DAYS, keepCopy, listCopies, readCopy, useShelf } from '../../src/app/recovery';
import { createWasmEngine } from '../helpers/wasmEngine';
import { memoryShelf } from '../helpers/memoryShelf';

const engines: Engine[] = [];
const createEngine = async () => { const e = await createWasmEngine(); engines.push(e); return e; };
let kept: ReturnType<typeof memoryShelf>;
beforeEach(() => { kept = memoryShelf(); useShelf(kept.shelf); });
afterEach(async () => {
  useShelf(undefined);
  for (const e of engines.splice(0)) await e.close().catch(() => {});
});
const enc = (s: string) => new TextEncoder().encode(s);
const view: SavedView = { slicers: [['a', ['x', Infinity]]], filters: [] };
async function shop() {
  const ds = createDataset(await createEngine());
  await importCsv(ds, 'shop.csv', enc('name,price\nTea,2\nCake,3\n'));
  await importCsv(ds, 'city.csv', enc('city\nPune\n'));
  return ds;
}

test('aCopyOpensAsTheSameReport', async () => {
  const ds = await shop();
  await keepCopy('r', 's', 'Shop', undefined, await odxParts(ds, () => view, new Map()));
  const [copy] = await listCopies();
  const back = await openOdx(await readCopy(copy), createEngine);
  expect(savedSignature(back.ds, back.view)).toBe(savedSignature(ds, view));
  expect(await back.ds.engine.query('SELECT name FROM shop ORDER BY price')).toEqual([{ name: 'Tea' }, { name: 'Cake' }]);
});

test('rowsAreWrittenOnceAndAgainOnlyWhenTheyChange', async () => {
  const ds = await shop();
  const known = new Map<string, number>();
  const keep = async () => keepCopy('r', 's', 'Shop', undefined, await odxParts(ds, () => view, known));
  await keep();
  expect((await addMeasure(ds, { table: 'shop', name: 'Total', expression: 'SUM(shop[price])' })).ok).toBe(true);
  await keep();
  expect(kept.written).toEqual([2, 0]);
  const incoming = await readCsvUpdate(ds, 'feb.csv', enc('name,price\nMilk,9\n'));
  const table = ds.tables[0].name;
  expect((await planUpdate(ds, table, incoming, { mode: 'replace', columns: {} })).problem).toBeUndefined();
  await updateTable(ds, table, incoming, { mode: 'replace', columns: {} });
  await keep();
  expect(kept.written).toEqual([2, 0, 1]);
  expect(kept.rows.size).toBe(2); // the replaced rows are gone
  const back = await openOdx(await readCopy((await listCopies())[0]), createEngine);
  expect(await back.ds.engine.query('SELECT name FROM shop')).toEqual([{ name: 'Milk' }]);
  expect(back.ds.measures.map((m) => m.name)).toEqual(['Total']);
});

test('tooMuchDataIsRefusedBeforeAnythingIsWritten', async () => {
  const known = new Map<string, number>();
  await expect(odxParts(await shop(), () => view, known, 4)).rejects.toThrow(TooManyValues); // 2 × 2 and 1 × 1
  expect(known.size).toBe(0);
});

test('oldCopiesGoAndAnIncompleteOneSaysSo', async () => {
  const parts = await odxParts(await shop(), () => view, new Map());
  await keepCopy('r', 's', 'Shop', undefined, parts);
  const [copy] = await listCopies();
  kept.rows.delete(copy.rows[0]);
  await expect(readCopy(copy)).rejects.toThrow('incomplete');
  const day = 86_400_000;
  expect(await listCopies(copy.at + KEEP_DAYS * day)).toHaveLength(1);
  expect(await listCopies(copy.at + KEEP_DAYS * day + 1)).toHaveLength(0);
  expect(kept.copies.size + kept.rows.size).toBe(0);
  await keepCopy('q', 's', 'Shop', undefined, parts);
  await dropCopy('q');
  expect(kept.copies.size + kept.rows.size).toBe(0);
});
