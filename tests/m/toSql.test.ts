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

describe('M escapes', () => {
  test('hashEscapesInStrings', () => {
    const e = parseM('{"a#(lf)b", "#(cr,lf)", "#(tab)", "#(#)(", "#(0041)", "#(0001F600)"}');
    expect(e).toMatchObject({
      k: 'list',
      items: [
        { value: 'a\nb' }, { value: '\r\n' }, { value: '\t' }, { value: '#(' }, { value: 'A' }, { value: '\u{1F600}' },
      ],
    });
    expect(() => parseM('"#(bogus)"')).toThrow(MSyntaxError);
  });

  test('escapedCellAndTabDelimiter', async () => {
    const inline = mTable(`let S = #table(type table [a = text], {{"a#(lf)b"}}) in S`, [['a', 'string']], 'Esc');
    const p1 = planPartition(inline);
    if (!p1.ok) throw new Error(p1.reason);
    for (const s of p1.sql(new Map())) await engine.exec(s);
    expect(await engine.query('SELECT a FROM "Esc"')).toEqual([{ a: 'a\nb' }]);

    const tab = mTable(
      `let S = Csv.Document(File.Contents("tab.csv"),[Delimiter="#(tab)", Encoding=65001, QuoteStyle=QuoteStyle.None]),
        H = Table.PromoteHeaders(S) in H`,
      [['x', 'string'], ['y', 'string']],
      'Tab',
    );
    const p2 = planPartition(tab);
    if (!p2.ok) throw new Error(p2.reason);
    await engine.registerFile('tab.csv', new TextEncoder().encode('x\ty\n1\t2\n'));
    for (const s of p2.sql(new Map([['tab.csv', 'tab.csv']]))) await engine.exec(s);
    expect(await engine.query('SELECT x, y FROM "Tab"')).toEqual([{ x: '1', y: '2' }]);
  });
});

const csvM = (file: string, extra = '', types = '') =>
  `let S = Csv.Document(File.Contents("${file}"),[Delimiter=",", Columns=2, Encoding=65001, QuoteStyle=QuoteStyle.None${extra}]),
    H = Table.PromoteHeaders(S)${types ? `, C = Table.TransformColumnTypes(H,{${types}}) in C` : ' in H'}`;

describe('cast warnings', () => {
  test('castCheckReportsFailedCasts', async () => {
    const plan = planPartition(mTable(csvM('chk.csv', '', '{"A", Int64.Type}').replace('Columns=2', 'Columns=1'), [['A', 'int64']], 'Chk'));
    if (!plan.ok) throw new Error(plan.reason);
    await engine.registerFile('chk.csv', new TextEncoder().encode('A\n\nx\n5'));
    const reg = new Map([['chk.csv', 'chk.csv']]);
    for (const s of plan.sql(reg)) await engine.exec(s);
    expect(await engine.query(plan.castCheckSql!(reg))).toEqual([{ column: 'A', failed: 1 }]);
    for (const s of plan.cleanupSql!()) await engine.exec(s);
    await expect(engine.query('SELECT * FROM "__stage_Chk"')).rejects.toThrow();
  });

  test('noCastsMeansNoCheck', () => {
    const plan = planPartition(mTable(`let S = #table(type table [a = text], {{"x"}}) in S`, [['a', 'string']]));
    expect(plan.ok && plan.castCheckSql).toBeFalsy();
  });
});

describe('loud failures', () => {
  async function run(name: string, content: string, m: string, cols: Array<[string, 'int64' | 'string' | 'double']>) {
    const plan = planPartition(mTable(m, cols, name));
    if (!plan.ok) throw new Error(plan.reason);
    await engine.registerFile(`${name}.csv`, new TextEncoder().encode(content));
    const reg = new Map([[`${name}.csv`, `${name}.csv`]]);
    for (const s of plan.sql(reg)) await engine.exec(s);
  }

  test('headerLackingModelColumnThrows', async () => {
    await expect(run('F1', 'A,B\n1,2\n', csvM('F1.csv'), [['A', 'string'], ['Z', 'string']])).rejects.toThrow();
  });
  test('shortFileMissingColumnThrows', async () => {
    await expect(run('F2', 'A\n1\n', csvM('F2.csv'), [['A', 'string'], ['B', 'string']])).rejects.toThrow();
  });
  test('typeStepOnAbsentColumnThrows', async () => {
    await expect(run('F3', 'A,B\n1,2\n', csvM('F3.csv', '', '{"Q", Int64.Type}'), [['A', 'string']])).rejects.toThrow();
  });
});

describe('Csv.Document option strictness', () => {
  const plan = (opts: string, extraPath = 'a.csv') =>
    planPartition(mTable(`let S = Csv.Document(File.Contents("${extraPath}"),[${opts}]) in S`, [['a', 'string']]));
  test('unknownOptionIsPlanError', () => {
    expect(plan('Delimiter=",", Foo=1')).toEqual({ ok: false, reason: 'M Csv.Document option Foo' });
  });
  test('nonNumericEncodingIsPlanError', () => {
    expect(plan('Encoding=Bogus').ok).toBe(false);
  });
  test('textEncodingMapped', () => {
    const p = plan('Encoding=TextEncoding.Windows');
    expect(p.ok && p.needs[0].encoding).toBe(1252);
  });
  test('sameFileTwoEncodingsIsPlanError', () => {
    const p = planPartition(
      mTable(
        `let A = Csv.Document(File.Contents("a.csv"),[Encoding=1252]), B = Csv.Document(File.Contents("a.csv"),[Encoding=65001]) in B`,
        [['a', 'string']],
      ),
    );
    expect(p.ok).toBe(false);
  });
});

describe('source culture', () => {
  const typed = (types: string) => mTable(csvM('c.csv', '', types), [['A', 'double'], ['B', 'string']], 'Cul');
  test('commaDecimalCultureMakesNumericCastsUnsupported', () => {
    const p = planPartition(typed('{"A", type number}'), 'de-DE');
    expect(p).toEqual({ ok: false, reason: expect.stringMatching(/de-DE/) });
    expect(planPartition(typed('{"A", Int64.Type}'), 'de-DE').ok).toBe(false);
  });
  test('commaDecimalCultureKeepsTextCasts', () => {
    expect(planPartition(typed('{"B", type text}'), 'de-DE').ok).toBe(true);
  });
  test('dotDecimalCultureKeepsNumericCasts', () => {
    expect(planPartition(typed('{"A", type number}'), 'en-IN').ok).toBe(true);
  });
  test('dateCastsNeedAYearFirstCulture', () => {
    expect(planPartition(typed('{"A", type date}'), 'en-IN').ok).toBe(false);
    expect(planPartition(typed('{"A", type datetime}'), 'en-US').ok).toBe(false);
    expect(planPartition(typed('{"A", type date}'), 'ja-JP').ok).toBe(true);
  });
  test('typeStepCultureArgumentOverridesTheModel', () => {
    const m = csvM('c.csv', '', '{"A", type number}').replace('}}) in C', '}}, "de-DE") in C');
    expect(planPartition(mTable(m, [['A', 'double']], 'Cul'), 'en-US').ok).toBe(false);
  });
  test('unknownCultureIsUnsupported', () => {
    expect(planPartition(typed('{"A", type number}'), 'xx-!!').ok).toBe(false);
  });
});
