import { afterAll, describe, expect, test } from 'vitest';
import { promises as fs } from 'node:fs';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { loadModel, findTable } from '../../src/model/load';
import type { Table } from '../../src/model/types';
import { decodeForDuckDb, emptyTableSql, planPartition } from '../../src/m/toSql';
import { MSyntaxError, parseM } from '../../src/m/parse';

const files = await fixtureFiles('tests/fixtures/flight');
const model = await loadModel(files, 'Flight_Delay_Diagnostic.SemanticModel');
const engine = await createNodeEngine();
afterAll(() => engine.close());

const FLIGHT_PATH = 'C:\\Users\\HP\\flight-delay-diagnostic\\data\\flights_dec2015_clean.csv';

function mTable(expression: string, cols: Array<[string, 'int64' | 'string' | 'double']>, name = 'T'): Table {
  return {
    name,
    measures: [],
    partitions: [{ kind: 'm', expression }],
    columns: cols.map(([c, dataType]) => ({ table: name, name: c, dataType, sourceColumn: c, summarizeBy: 'none', isHidden: false })),
  };
}

describe('M partitions to DuckDB', () => {
  test('fileNeedFromAbsolutePath', () => {
    const plan = planPartition(findTable(model, 'flights_dec2015_clean')!);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.needs).toEqual([{ originalPath: FLIGHT_PATH, fileName: 'flights_dec2015_clean.csv', encoding: 1252 }]);
  });

  test('loadsReferenceCsvSample', async () => {
    const table = findTable(model, 'flights_dec2015_clean')!;
    const plan = planPartition(table);
    if (!plan.ok) throw new Error(plan.reason);
    const raw = new Uint8Array(await fs.readFile('tests/fixtures/flight_sample.csv'));
    await engine.registerFile('flights_dec2015_clean.csv', decodeForDuckDb(raw, plan.needs[0].encoding));
    for (const s of plan.sql(new Map([[FLIGHT_PATH, 'flights_dec2015_clean.csv']]))) await engine.exec(s);
    const [{ n }] = await engine.query('SELECT COUNT(*) AS n FROM "flights_dec2015_clean"');
    expect(n).toBe(2000);
    const cols = await engine.query('PRAGMA table_info("flights_dec2015_clean")');
    expect(cols.map((c) => c.name)).toEqual(table.columns.filter((c) => !c.expression).map((c) => c.name));
    const [row] = await engine.query('SELECT "DAY", "AIRLINE_NAME" FROM "flights_dec2015_clean" LIMIT 1');
    expect(typeof row.DAY).toBe('number');
    expect(typeof row.AIRLINE_NAME).toBe('string');
  });

  test('loadsHashTable', async () => {
    const plan = planPartition(findTable(model, 'Cascade Summary')!);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.needs).toEqual([]);
    for (const s of plan.sql(new Map())) await engine.exec(s);
    const rows = await engine.query('SELECT * FROM "Cascade Summary" ORDER BY 2 DESC');
    expect(rows).toEqual([
      { 'Previous flight status': 'Previous flight delayed', 'Current delay rate': 70.45 },
      { 'Previous flight status': 'Previous flight not delayed', 'Current delay rate': 11.43 },
    ]);
    const types = await engine.query('PRAGMA table_info("Cascade Summary")');
    expect(types.map((t) => t.type)).toEqual(['VARCHAR', 'DOUBLE']);
  });

  test('badIntBecomesNull', async () => {
    const t = mTable(
      `let Source = Csv.Document(File.Contents("C:\\d\\bad.csv"),[Delimiter=",", Columns=1, Encoding=65001, QuoteStyle=QuoteStyle.None]),
        H = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),
        C = Table.TransformColumnTypes(H,{{"A", Int64.Type}}) in C`,
      [['A', 'int64']],
      'Bad',
    );
    const plan = planPartition(t);
    if (!plan.ok) throw new Error(plan.reason);
    await engine.registerFile('bad.csv', new TextEncoder().encode('A\n\nx\n5'));
    for (const s of plan.sql(new Map([['C:\\d\\bad.csv', 'bad.csv']]))) await engine.exec(s);
    const rows = await engine.query('SELECT "A" FROM "Bad"');
    expect(rows.map((r) => r.A)).toEqual([null, null, 5]);
  });

  test('duplicateAndEmptyHeadersDoNotCrash', async () => {
    const t = mTable(
      `let S = Csv.Document(File.Contents("dup.csv"),[Delimiter=",", Columns=3, Encoding=65001, QuoteStyle=QuoteStyle.None]),
        H = Table.PromoteHeaders(S, [PromoteAllScalars=true]) in H`,
      [['A', 'string']],
      'Dup',
    );
    const plan = planPartition(t);
    if (!plan.ok) throw new Error(plan.reason);
    await engine.registerFile('dup.csv', new TextEncoder().encode('A,,A\n1,2,3\n'));
    for (const s of plan.sql(new Map([['dup.csv', 'dup.csv']]))) await engine.exec(s);
    expect(await engine.query('SELECT "A" FROM "Dup"')).toEqual([{ A: '1' }]);
  });

  test('missingSourceColumnIsPlanErrorForInlineTable', () => {
    const t = mTable(`let S = #table(type table [a = text], {{"x"}}) in S`, [['zzz', 'string']]);
    const plan = planPartition(t);
    expect(plan).toEqual({ ok: false, reason: 'column zzz not found in source' });
  });

  test('typeTransformOnMissingColumnIsPlanError', () => {
    const t = mTable(
      `let S = #table(type table [a = text], {{"x"}}), C = Table.TransformColumnTypes(S,{{"b", Int64.Type}}) in C`,
      [['a', 'string']],
    );
    const plan = planPartition(t);
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain('b');
  });

  test('calculatedColumnsAreNotLoaded', () => {
    const f = findTable(model, 'flights_dec2015_clean')!;
    const sql = emptyTableSql(f);
    expect(sql).toContain('"DAY" BIGINT');
    expect(sql).not.toContain('Day Name');
  });

  test('decodes1252', () => {
    const out = decodeForDuckDb(new Uint8Array([0x93, 0x41, 0x94]), 1252);
    expect(new TextDecoder().decode(out)).toBe('\u201cA\u201d');
  });

  test('decodesUtf8StrippingBom', () => {
    const out = decodeForDuckDb(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]), 65001);
    expect(Array.from(out)).toEqual([0x41]);
    expect(() => decodeForDuckDb(new Uint8Array([1]), 932)).toThrow(/932/);
  });

  test('unsupportedStepReported', () => {
    const t = mTable(`let S = #table(type table [a = text], {{"x"}}), P = Table.Pivot(S, {"x"}, "a", "a") in P`, [['a', 'string']]);
    const plan = planPartition(t);
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain('Table.Pivot');
  });
});

describe('parseM', () => {
  test('parsesCommentsAndQuotedIdentifiers', () => {
    const e = parseM('// c\nlet /* x */ #"A b" = {1, -2.5e1, "q""r", true, null} in #"A b"');
    expect(e).toMatchObject({ k: 'let', bindings: [{ name: 'A b', value: { k: 'list' } }], body: { k: 'id', name: 'A b' } });
  });
  test('syntaxErrorThrows', () => {
    expect(() => parseM('let a = in a')).toThrow(MSyntaxError);
    expect(() => parseM('"unterminated')).toThrow(MSyntaxError);
  });
});
