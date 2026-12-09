import { expect, test } from 'vitest';
import { createNodeEngine } from '../helpers/nodeEngine';
import { createDataset, importCsv } from '../../src/data/dataset';
import { datasetProject, importKind } from '../../src/data/workspace';

test('datasetProjectShape', async () => {
  const engine = await createNodeEngine();
  try {
    const ds = createDataset(engine);
    await importCsv(ds, 'shop.csv', new TextEncoder().encode('a,b\n1,x\n2,y\n'));
    const p = datasetProject(ds, 'shop');
    expect(p.report.pages.length).toBe(0);
    expect(p.layoutOnly).toBe(false);
    expect(p.model.tables[0].name).toBe('shop');
    expect(p.dataset).toBe(ds);
    expect(p.engine).toBe(engine);
    expect(p.project.name).toBe('shop');
  } finally {
    await engine.close();
  }
});

test('importKindByExtension', () => {
  expect(importKind('A.CSV')).toBe('csv');
  expect(importKind('b.XLSX')).toBe('xlsx');
  expect(importKind('c.xls')).toBe('xls');
  expect(importKind('d.txt')).toBe('other');
});
