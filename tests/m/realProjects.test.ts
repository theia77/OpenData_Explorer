import { afterEach, describe, expect, test } from 'vitest';
import { loadModel } from '../../src/model/load';
import { planPartition } from '../../src/m/toSql';
import { memoryProjectFiles } from '../../src/project/files';
import type { Column, DataType, Table } from '../../src/model/types';
import { createNodeEngine } from '../helpers/nodeEngine';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => { while (engines.length) await engines.pop()!.close(); });
async function engine() {
  const e = await createNodeEngine();
  engines.push(e);
  return e;
}
const col = (name: string, dataType: DataType): Column => ({ table: 'T', name, dataType, sourceColumn: name, summarizeBy: 'none', isHidden: false });
const table = (columns: Column[], expression: string): Table => ({ name: 'T', columns, measures: [], partitions: [{ kind: 'm', expression }] });

const csvOf = (path: string, types = '') => `let Source = Csv.Document(File.Contents(${path}), [Delimiter=",", Encoding=65001]),
  P = Table.PromoteHeaders(Source, [PromoteAllScalars=true])${types ? `, T = Table.TransformColumnTypes(P, ${types})` : ''} in ${types ? 'T' : 'P'}`;

describe('a path built from a parameter', () => {
  const model = (expressions: string) => loadModel(memoryProjectFiles({
    'M/definition/model.tmdl': 'model Model\n\tculture: en-US\n',
    'M/definition/expressions.tmdl': expressions,
  }), 'M');
  const param = 'expression Folder = "C:\\data\\" meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]\n\tlineageTag: x\n';

  test('is joined to the file name', async () => {
    const m = await model(param);
    expect(m.parameters).toEqual({ Folder: 'C:\\data\\' });
    expect(m.unsupported).toEqual([]);
    for (const path of ['Folder & "a.csv"', '#"Folder" & "a" & ".csv"', '(Folder & "a.csv")']) {
      const p = planPartition(table([col('a', 'string')], csvOf(path)), 'en-US', m.parameters);
      expect(p.ok && p.needs.map((n) => [n.originalPath, n.fileName])).toEqual([['C:\\data\\a.csv', 'a.csv']]);
    }
  });

  test('may be a step of the query itself', () => {
    const p = planPartition(table([col('a', 'string')], 'let F = "C:\\x\\", S = Csv.Document(File.Contents(F & "a.csv"), [Delimiter=","]), P = Table.PromoteHeaders(S) in P'));
    expect(p.ok && p.needs[0].originalPath).toBe('C:\\x\\a.csv');
  });

  test('an unknown name is refused by that name', () => {
    const p = planPartition(table([col('a', 'string')], csvOf('Nope & "a.csv"')));
    expect(p).toEqual({ ok: false, reason: 'M identifier Nope' });
  });

  test('a shared query that is not a parameter stays listed', async () => {
    const m = await model('expression Helper = (x) => x + 1\n\tlineageTag: x\n');
    expect(m.parameters).toEqual({});
    expect(m.unsupported).toHaveLength(1);
  });
});

describe('dates written as text', () => {
  const load = async (culture: string, type: string, values: string[]) => {
    const e = await engine();
    const p = planPartition(table([col('d', 'dateTime')], csvOf('"a.csv"', `{{"d", ${type}}}`)), culture);
    if (!p.ok) return p.reason;
    await e.registerFile('a.csv', new TextEncoder().encode(['d', ...values.map((v) => `"${v}"`)].join('\n')));
    for (const sql of p.sql(new Map([['a.csv', 'a.csv']]))) await e.exec(sql);
    const failed = await e.query(p.castCheckSql!(new Map()));
    const rows = await e.query('SELECT strftime(d, \'%Y-%m-%d %H:%M\') AS d FROM "T"');
    return { rows: rows.map((r) => r.d), failed: failed.map((r) => Number(r.failed)) };
  };

  test('year first reads the same in every culture', async () => {
    for (const c of ['en-US', 'en-GB', 'de-DE', 'sv-SE']) {
      expect(await load(c, 'type date', ['2024-02-01', '2023-12-31'])).toEqual({ rows: ['2024-02-01 00:00', '2023-12-31 00:00'], failed: [] });
    }
  });
  test('month first in the United States, day first elsewhere', async () => {
    expect(await load('en-US', 'type date', ['2/1/2024', '12/31/2023'])).toEqual({ rows: ['2024-02-01 00:00', '2023-12-31 00:00'], failed: [] });
    expect(await load('en-GB', 'type date', ['2/1/2024', '31/12/2023'])).toEqual({ rows: ['2024-01-02 00:00', '2023-12-31 00:00'], failed: [] });
    expect(await load('de-DE', 'type date', ['2.1.2024'])).toEqual({ rows: ['2024-01-02 00:00'], failed: [] });
  });
  test('with a time', async () => {
    expect(await load('en-US', 'type datetime', ['2/1/2024 1:05:00 PM', '2/1/2024 13:05', '2024-02-01 13:05:00']))
      .toEqual({ rows: ['2024-02-01 13:05', '2024-02-01 13:05', '2024-02-01 13:05'], failed: [] });
  });
  test('one that does not fit is counted, never guessed', async () => {
    expect(await load('en-US', 'type date', ['31/12/2023', '1/2/2024'])).toEqual({ rows: [null, '2024-01-02 00:00'], failed: [1] });
  });
  test('numbers with a decimal comma are still refused', async () => {
    const p = planPartition(table([col('n', 'double')], csvOf('"a.csv"', '{{"n", type number}}')), 'de-DE');
    expect(p.ok).toBe(false);
  });
});

test('#table with a plain list of names takes the types of the model', async () => {
  const e = await engine();
  const p = planPartition(table([col('_Hidden', 'string'), col('n', 'int64')], 'let S = #table({"_Hidden", "n"}, {{1, 2}}) in S'));
  if (!p.ok) throw new Error(p.reason);
  for (const sql of p.sql(new Map())) await e.exec(sql);
  expect(await e.query('SELECT "_Hidden" AS h, typeof(n) AS t FROM "T"')).toEqual([{ h: '1', t: 'BIGINT' }]);
});
