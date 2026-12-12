import { expect, test } from 'vitest';
import { createDataset, importCsv } from '../../src/data/dataset';
import { createNodeEngine } from '../helpers/nodeEngine';
import { createWasmEngine } from '../helpers/wasmEngine';

const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => `${from + i},${i},${i}`).join('\n');

async function load(text: string) {
  const engine = await createNodeEngine();
  try {
    const table = await importCsv(createDataset(engine), 'f.csv', new TextEncoder().encode(text));
    const [{ c }] = await engine.query(`SELECT COUNT(*) AS c FROM "${table.name}"`);
    return { rows: Number(c), columns: table.columns.map((x) => x.name), notes: table.notes };
  } finally {
    await engine.close();
  }
}

test('rowsStartingWithAHashAreKept', async () => {
  expect((await load(`id,a,b\n${rows(1, 3)}\n#4,4,4\n${rows(5, 3)}\n`)).rows).toBe(7);
});

test('unevenTopRowsAreRefusedRatherThanSkipped', async () => {
  await expect(load(`id,a\n1,2\n3,4\n${rows(5, 20)}\n`)).rejects.toThrow(/lines 1 to 3[\s\S]*Nothing was imported/);
  await expect(load(`a,b\n1,2\n3,4\n\nid,x,y\n${rows(1, 20)}\n`)).rejects.toThrow('Nothing was imported');
});

test('titleLinesAreLeftOutAndSaidSo', async () => {
  const t = await load('My report\n\nname,salary,dept\nAsha,91000,A\nBob,85000,B\n');
  expect([t.rows, t.columns]).toEqual([2, ['name', 'salary', 'dept']]);
  expect(t.notes[0]).toMatch(/2 lines above the column names were left out: "My report"/);
  const quoted = await load('"Sales, 2026"\nname,salary,dept\nAsha,91000,A\nBob,85000,B\n');
  expect(quoted.notes[0]).toMatch(/1 line above the column names was left out/);
});

test('anOrdinaryFileHasNoNote', async () => {
  expect(await load('name,salary\nAsha,1\nBob,2\n')).toEqual({ rows: 2, columns: ['name', 'salary'], notes: [] });
});

test('theBrowserEngineKeepsTheRowsToo', async () => {
  const engine = await createWasmEngine();
  try {
    const ds = createDataset(engine);
    const enc = (s: string) => new TextEncoder().encode(s);
    const kept = await importCsv(ds, 'h.csv', enc(`id,a,b\n${rows(1, 3)}\n#4,4,4\n${rows(5, 3)}\n`));
    expect((await engine.query(`SELECT COUNT(*) AS c FROM "${kept.name}"`))[0].c).toBe(7);
    await expect(importCsv(ds, 'u.csv', enc(`id,a\n1,2\n3,4\n${rows(5, 20)}\n`))).rejects.toThrow('Nothing was imported');
  } finally {
    await engine.close();
  }
}, 30_000);
