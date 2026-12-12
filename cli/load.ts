import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { JSDOM } from 'jsdom';
import { createDataset, importCsv, type Dataset, type ImportedTable } from '../src/data/dataset';
import { importKind } from '../src/data/workspace';
import { importSheet, readWorkbook } from '../src/data/xlsx';
import { sqlString } from '../src/engine/engine';
import { registerEngineFile } from '../src/engine/sandbox';
import { createCliEngine } from './engine';

const NO_HEADER = 'This file seems to have no header row: its first row would be taken as column names. '
  + 'Add a row naming the columns. (Columns named with a bare number or date are read the same way.)';
const looksLikeValue = (name: string) => /^[-+]?[\d.,\s]+%?$/.test(name) || /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(name);

/** The first row becomes the column names, which are sent on, so a file whose first row is data is refused. */
async function checkHeader(ds: Dataset, table: ImportedTable, csv?: Uint8Array) {
  let header = !table.columns.some((c) => looksLikeValue(c.name));
  if (header && csv) {
    const path = await registerEngineFile(ds.engine, 'header.csv', csv.slice());
    const [sniffed] = await ds.engine.query(`SELECT HasHeader AS h FROM sniff_csv(${sqlString(path)}, sample_size=-1)`)
      .catch(() => []);
    await ds.engine.dropFile?.('header.csv');
    header = sniffed?.h !== false;
  }
  if (!header) throw new Error(NO_HEADER);
}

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
    if (kind === 'csv') {
      const table = await importCsv(ds, name, bytes);
      await checkHeader(ds, table, bytes);
      return { ds, table };
    }
    const book = await readWorkbook(name, bytes);
    const filled = book.sheets.filter((s) => !s.empty).map((s) => s.name);
    const chosen = sheet ?? (filled.length === 1 ? filled[0] : undefined);
    if (chosen === undefined || !filled.includes(chosen)) throw new Error(`Choose a sheet: ${filled.join(', ')}.`);
    const table = await importSheet(ds, book, chosen);
    await checkHeader(ds, table);
    return { ds, table };
  } catch (e) {
    await ds.engine.close();
    throw e;
  }
}
