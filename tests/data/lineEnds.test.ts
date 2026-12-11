import { afterEach, expect, test } from 'vitest';
import type { Engine } from '../../src/engine/engine';
import { createDataset, importCsv } from '../../src/data/dataset';
import { normaliseLineEnds } from '../../src/data/text';
import { createWasmEngine } from '../helpers/wasmEngine';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

test('lineEndsOutsideQuotesBecomeNewlinesAndInsideQuotesStay', () => {
  expect(dec(normaliseLineEnds(enc('a,b\r\n1,2\r3,4\n5,6\r\n')))).toBe('a,b\n1,2\n3,4\n5,6\n');
  expect(dec(normaliseLineEnds(enc('a,b\r1,"x\ry\r\nz"\r2,"say ""hi""\r"\r')))).toBe('a,b\n1,"x\ry\r\nz"\n2,"say ""hi""\r"\n');
  expect(dec(normaliseLineEnds(enc('a\r\r1\r')))).toBe('a\n\n1\n'); // an empty line stays an empty line
});

test('aFileThatNeedsNoChangeIsReturnedAsIs', () => {
  const bytes = enc('a,b\n1,"x\r\ny"\n');
  expect(normaliseLineEnds(bytes)).toBe(bytes);
});

let engine: Engine | undefined;
afterEach(async () => { await engine?.close(); engine = undefined; });

test('aCsvWithMixedLineEndingsImportsEveryRowOnce', async () => {
  engine = await createWasmEngine();
  const ds = createDataset(engine);
  // The first line ends CRLF, the rest CR alone: DuckDB's strict parser refuses this as it is.
  const t = await importCsv(ds, 'mixed.csv', enc('id,name,note\r\n1,Ann,"a, b"\r2,Bo,"line\rbreak"\r3,Cy,\r'));
  expect(t.columns.map((c) => c.name)).toEqual(['id', 'name', 'note']);
  expect(await engine.query(`SELECT id, name, note FROM "${t.name}" ORDER BY id`)).toEqual([
    { id: 1, name: 'Ann', note: 'a, b' },
    { id: 2, name: 'Bo', note: 'line\rbreak' },
    { id: 3, name: 'Cy', note: null },
  ]);
});
