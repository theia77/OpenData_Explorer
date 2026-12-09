import { afterEach, expect, test } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { loadSampleProject, SAMPLE_FETCH_ERROR } from '../../src/app/sample';
import { createNodeEngine } from '../helpers/nodeEngine';
import { buildVisualQuery } from '../../src/query/visualQuery';
import { SqlEvaluator } from '../../src/dax/evaluator';

const engines: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (engines.length) await engines.pop()!.close();
});
async function newEngine() {
  const e = await createNodeEngine();
  engines.push(e);
  return e;
}

const SAMPLE_DIR = path.resolve('public/sample');

/** Serves `./sample/...` from public/sample on disk, as the static site does. */
const diskFetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (!url.startsWith('./sample/')) return { ok: false, status: 404 } as Response;
  const rel = url.slice('./sample/'.length).split('/').map(decodeURIComponent).join('/');
  try {
    const bytes = await fs.readFile(path.join(SAMPLE_DIR, rel));
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(bytes.toString('utf-8')),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    } as Response;
  } catch {
    return { ok: false, status: 404 } as Response;
  }
}) as typeof fetch;

test('sampleLoadsWithMemoryFiles', async () => {
  const loaded = await loadSampleProject(newEngine, () => {}, diskFetch);
  expect(loaded.layoutOnly).toBe(false);
  expect(loaded.issues).toEqual([]);

  const page = loaded.report.pages.find((p) => p.name === 'overview')!;
  const visual = page.visuals.find((v) => v.name === 'overview_kpi_operated')!;
  const spec = buildVisualQuery(loaded.report, page, visual, loaded.model, { slicers: new Map(), filterOverrides: new Map() });
  if (spec === null || 'unsupported' in spec) throw new Error('card visual did not build');
  const result = await new SqlEvaluator(loaded.engine, loaded.model).evaluate(spec.query);
  if (!('rows' in result)) throw new Error('card visual did not evaluate');

  // [Total Operated Flights] = rows neither cancelled nor diverted, counted straight from the CSV by DuckDB.
  const csv = path.join(SAMPLE_DIR, 'flight_sample.csv').replace(/\\/g, '/');
  const [expected] = await (await newEngine()).query(
    `SELECT COUNT(*) AS n FROM read_csv('${csv}', header = true) WHERE CANCELLED = 0 AND DIVERTED = 0`,
  );
  expect(Number(expected.n)).toBeGreaterThan(0);
  expect(Object.values(result.rows[0]).map(Number)).toContain(Number(expected.n));
});

test('sampleFetchFailureRejectsWithFriendlyMessage', async () => {
  const offline = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
  let created = 0;
  await expect(loadSampleProject(async () => { created++; return newEngine(); }, () => {}, offline))
    .rejects.toThrow(SAMPLE_FETCH_ERROR);
  expect(created).toBe(0);
  const notFound = (async () => ({ ok: false, status: 404 }) as Response) as typeof fetch;
  await expect(loadSampleProject(newEngine, () => {}, notFound)).rejects.toThrow(SAMPLE_FETCH_ERROR);
});

test('sampleDataFetchFailureRejectsAndClosesTheEngine', async () => {
  // The project files arrive but the data file does not: never a layout-only load.
  const noData = (async (input: RequestInfo | URL) =>
    String(input).endsWith('/flight_sample.csv') ? ({ ok: false, status: 503 } as Response) : diskFetch(input)) as typeof fetch;
  let closed = 0;
  const createEngine = async () => {
    const engine = await newEngine();
    return { ...engine, close: async () => { closed++; } };
  };
  await expect(loadSampleProject(createEngine, () => {}, noData)).rejects.toThrow(SAMPLE_FETCH_ERROR);
  expect(closed).toBe(1);
});
