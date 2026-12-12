import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { JSDOM } from 'jsdom';
import { createDataset, importCsv, type Dataset, type ImportedTable } from '../src/data/dataset';
import { importKind } from '../src/data/workspace';
import { importSheet, readWorkbook } from '../src/data/xlsx';
import { createCliEngine } from './engine';

/** Imports one CSV or Excel sheet into a new engine, which the caller closes. */
export async function loadData(path: string, sheet?: string): Promise<{ ds: Dataset; table: ImportedTable }> {
  const name = basename(path);
  const kind = importKind(name);
  if (kind !== 'csv' && kind !== 'xlsx') throw new Error('Give a .csv or .xlsx file.');
  const bytes = new Uint8Array(await readFile(path));
  // Excel files are XML inside, and Node has no parser for it.
  if (kind === 'xlsx') globalThis.DOMParser ??= new JSDOM('').window.DOMParser;
  const ds = createDataset(await createCliEngine());
  try {
    if (kind === 'csv') return { ds, table: await importCsv(ds, name, bytes) };
    const book = await readWorkbook(name, bytes);
    const filled = book.sheets.filter((s) => !s.empty).map((s) => s.name);
    const chosen = sheet ?? (filled.length === 1 ? filled[0] : undefined);
    if (chosen === undefined || !filled.includes(chosen)) throw new Error(`Choose a sheet: ${filled.join(', ')}.`);
    return { ds, table: await importSheet(ds, book, chosen) };
  } catch (e) {
    await ds.engine.close();
    throw e;
  }
}
