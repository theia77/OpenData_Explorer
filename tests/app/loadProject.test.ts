import { afterEach, expect, test, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { autoResolve, loadProject, OUT_OF_MEMORY_MESSAGE, type FileResolver } from '../../src/app/loadProject';
import { findPbipProjects, findPbipProjectsDetailed } from '../../src/project/pbip';
import { joinPath, memoryProjectFiles, type ProjectFiles } from '../../src/project/files';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import type { Engine } from '../../src/engine/engine';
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

/** The reference fixture plus extra files (e.g. a data file in a folder). */
async function withExtra(extra: Record<string, Uint8Array>): Promise<ProjectFiles> {
  const base = await fixtureFiles('tests/fixtures/parcel');
  const entries: Record<string, Uint8Array> = { ...extra };
  for (const p of base.list()) entries[p] = await base.read(p);
  return memoryProjectFiles(entries);
}
const sample = async () => new Uint8Array(await fs.readFile('tests/fixtures/parcel_sample.csv'));
const noProgress = () => {};

test('autoMatchesByFileName', async () => {
  const files = await withExtra({ 'data/PARCELS.csv': await sample() });
  const [project] = await findPbipProjects(files);
  const dialog = vi.fn<FileResolver>(async () => null);
  const loaded = await loadProject(files, project, await newEngine(), dialog, noProgress);
  expect(dialog).not.toHaveBeenCalled();
  expect(loaded.layoutOnly).toBe(false);
  expect(Number((await loaded.engine.query('SELECT COUNT(*) AS n FROM parcels'))[0].n)).toBe(2000);
});

test('skippedFileGivesEmptyTable', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const loaded = await loadProject(files, project, await newEngine(), async () => null, noProgress);
  expect(Number((await loaded.engine.query('SELECT COUNT(*) AS n FROM parcels'))[0].n)).toBe(0);
  expect(loaded.issues.some((i) => i.reason.includes('parcels.csv'))).toBe(true);
  expect(loaded.layoutOnly).toBe(true);
});

test('loadsFixtureWithSample', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const bytes = await sample();
  const loaded = await loadProject(files, project, await newEngine(), async () => bytes, noProgress);
  expect(loaded.model.tables).toHaveLength(3);
  for (const t of loaded.model.tables) {
    await expect(loaded.engine.query(`SELECT COUNT(*) AS n FROM "${t.name}"`)).resolves.toBeDefined();
  }
  expect(Number((await loaded.engine.query('SELECT COUNT(*) AS n FROM "Delay Causes"'))[0].n)).toBe(5);
  // staging tables are dropped
  const stages = await loaded.engine.query("SELECT table_name FROM information_schema.tables WHERE table_name LIKE '__stage_%'");
  expect(stages).toEqual([]);
  expect(loaded.report.pages.length).toBeGreaterThan(0);
});

test('confirmLargeDeclinedSkipsData', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const bytes = await sample();
  const confirm = vi.fn(async () => false);
  const loaded = await loadProject(files, project, await newEngine(), async () => bytes, noProgress,
    { confirmLarge: confirm, largeBytes: 10 });
  expect(confirm).toHaveBeenCalledOnce();
  expect(loaded.layoutOnly).toBe(true);
});

test('outOfMemoryGivesFriendlyIssue', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const real = await newEngine();
  const engine: Engine = {
    ...real,
    exec: async (sql) => {
      if (sql.includes('parcels') && sql.startsWith('CREATE OR REPLACE TABLE "__stage')) {
        throw new Error('Out of Memory Error: could not allocate block');
      }
      return real.exec(sql);
    },
    query: (sql) => real.query(sql),
    registerFile: (n, b) => real.registerFile(n, b),
  };
  const bytes = await sample();
  const loaded = await loadProject(files, project, engine, async () => bytes, noProgress);
  expect(loaded.issues.some((i) => i.reason === OUT_OF_MEMORY_MESSAGE)).toBe(true);
});

test('noBytesAreReadBeforeConfirmLargeAnswers', async () => {
  const base = await withExtra({ 'data/PARCELS.csv': await sample() });
  const reads: string[] = [];
  let answered = false;
  const files: ProjectFiles = {
    ...base,
    read: async (p) => {
      if (p.endsWith('.csv')) {
        reads.push(p);
        expect(answered).toBe(true);
      }
      return base.read(p);
    },
  };
  const [project] = await findPbipProjects(files);
  const confirm = vi.fn(async () => {
    expect(reads).toEqual([]);
    answered = true;
    return true;
  });
  await loadProject(files, project, await newEngine(), async () => null, noProgress, { confirmLarge: confirm, largeBytes: 10 });
  expect(confirm).toHaveBeenCalledOnce();
  expect(reads.length).toBeGreaterThan(0);
});

test('declinedLargeNeverReadsResolverFiles', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const read = vi.fn(async () => {
    throw new Error('must not be read');
  });
  const resolver = vi.fn<FileResolver>(async () => ({ size: 100, read }));
  const loaded = await loadProject(files, project, await newEngine(), resolver, noProgress,
    { confirmLarge: async () => false, largeBytes: 10 });
  expect(read).not.toHaveBeenCalled();
  expect(resolver).toHaveBeenCalledOnce();
  expect(loaded.layoutOnly).toBe(true);
});

test('errorMentioningRoomKeepsItsOwnMessage', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const real = await newEngine();
  const engine: Engine = {
    ...real,
    exec: async (sql) => {
      if (sql.includes('parcels') && sql.startsWith('CREATE OR REPLACE TABLE "__stage')) {
        throw new Error('Binder Error: column "Room" not found; zoom level unknown');
      }
      return real.exec(sql);
    },
    query: (sql) => real.query(sql),
    registerFile: (n, b) => real.registerFile(n, b),
  };
  const loaded = await loadProject(files, project, engine, async () => await sample(), noProgress);
  expect(loaded.issues.some((i) => i.reason.includes('column "Room" not found'))).toBe(true);
  expect(loaded.issues.some((i) => i.reason === OUT_OF_MEMORY_MESSAGE)).toBe(false);
});

test('autoResolveIsCaseInsensitiveAndNullWhenAbsent', async () => {
  const files = memoryProjectFiles({ 'a/B.CSV': 'x' });
  const need = { originalPath: 'C:\\x\\b.csv', fileName: 'b.csv', encoding: 65001 };
  expect(await autoResolve(files, need)).not.toBeNull();
  expect(await autoResolve(files, { ...need, originalPath: 'c.csv' })).toBeNull();
});

test('autoResolveTieBetweenSameNamedFilesAsksTheUser', async () => {
  const files = memoryProjectFiles({ 'a/2015/parcels.csv': 'x', 'b/2016/parcels.csv': 'y' });
  const need = { originalPath: 'C:\\data\\2017\\parcels.csv', fileName: 'parcels.csv', encoding: 65001 };
  expect(await autoResolve(files, need)).toBeNull();
});

test('autoResolvePrefersTheDeeperPathMatch', async () => {
  const files = memoryProjectFiles({ 'backup/parcels.csv': 'old', 'data/2015/parcels.csv': 'a', 'data/2016/parcels.csv': 'b' });
  const text = async (need: { originalPath: string }) =>
    new TextDecoder().decode(await (await autoResolve(files, { ...need, fileName: 'parcels.csv', encoding: 65001 }))!.read());
  expect(await text({ originalPath: 'C:\\proj\\data\\2015\\parcels.csv' })).toBe('a');
  expect(await text({ originalPath: 'C:\\proj\\data\\2016\\PARCELS.csv' })).toBe('b');
});

test('joinPathAcceptsBackslashesAndRefusesToEscapeRoot', () => {
  expect(joinPath('a\\b', '..\\c/d')).toBe('a/c/d');
  expect(() => joinPath('a', '../../x')).toThrow(/leaves the opened folder/);
});

test('findPbipReportsSkippedProjects', async () => {
  const files = memoryProjectFiles({
    'live.pbip': JSON.stringify({ artifacts: [{ report: { path: 'live.Report' } }] }),
    'live.Report/definition.pbir': JSON.stringify({ datasetReference: { byConnection: { connectionString: 'x' } } }),
    'nopbir.pbip': JSON.stringify({ artifacts: [{ report: { path: 'nopbir.Report' } }] }),
  });
  const { projects, skipped } = await findPbipProjectsDetailed(files);
  expect(projects).toEqual([]);
  expect(skipped).toEqual([
    { pbipPath: 'live.pbip', reason: "This report uses a live connection to a dataset, which isn't supported" },
    { pbipPath: 'nopbir.pbip', reason: 'Missing definition.pbir in the report folder' },
  ]);
});

/** The reference fixture with one file's text edited. */
async function withEdited(path: string, edit: (text: string) => string, extra: Record<string, Uint8Array> = {}): Promise<ProjectFiles> {
  const base = await withExtra(extra);
  const entries: Record<string, Uint8Array> = {};
  for (const p of base.list()) entries[p] = await base.read(p);
  entries[path] = new TextEncoder().encode(edit(new TextDecoder().decode(entries[path])));
  return memoryProjectFiles(entries);
}
const MODEL_DEF = 'Parcel_Delay_Report.SemanticModel/definition';

/** Builds and evaluates one visual of the loaded project, as the UI does. */
async function runVisual(loaded: Awaited<ReturnType<typeof loadProject>>, pageName: string, visualName: string) {
  const page = loaded.report.pages.find((p) => p.name === pageName)!;
  const visual = page.visuals.find((v) => v.name === visualName)!;
  const spec = buildVisualQuery(loaded.report, page, visual, loaded.model, { slicers: new Map(), filterOverrides: new Map() });
  if (spec === null || 'unsupported' in spec) return spec;
  return new SqlEvaluator(loaded.engine, loaded.model).evaluate(spec.query);
}

test('failedTableMakesItsVisualsUnsupported', async () => {
  const files = await withEdited(`${MODEL_DEF}/tables/Cascade Summary.tmdl`, (t) => t.replace('#table(', 'Json.Document('));
  const [project] = await findPbipProjects(files);
  const loaded = await loadProject(files, project, await newEngine(), async () => await sample(), noProgress);
  const failed = await runVisual(loaded, 'delay_propagation', 'delay_propagation_kpi_after_delayed');
  expect(failed).toMatchObject({ unsupported: true });
  expect((failed as { reason: string }).reason).toMatch(/Cascade Summary/);
  const good = await runVisual(loaded, 'overview', 'overview_kpi_operated');
  expect(good).not.toBeNull();
  expect('rows' in good! && good.rows.length).toBe(1);
  // Listed once, not twice.
  expect(loaded.issues.filter((i) => i.where === 'table Cascade Summary')).toHaveLength(1);
});

test('commaDecimalSourceCultureMakesTheTableUnsupported', async () => {
  const files = await withEdited(`${MODEL_DEF}/model.tmdl`, (t) => t.replace('sourceQueryCulture: en-IN', 'sourceQueryCulture: de-DE'));
  const [project] = await findPbipProjects(files);
  const loaded = await loadProject(files, project, await newEngine(), async () => await sample(), noProgress);
  expect(loaded.model.unsupported.some((u) => u.where === 'table parcels')).toBe(true);
  expect(await runVisual(loaded, 'overview', 'overview_kpi_operated')).toMatchObject({ unsupported: true });
  // The inline #table partition does not parse text, so it still loads.
  expect(await runVisual(loaded, 'delay_propagation', 'delay_propagation_kpi_after_delayed')).toMatchObject({ rows: [expect.anything()] });
});

test('failedLoadClosesTheEngine', async () => {
  const files = memoryProjectFiles({});
  const project = { name: 'x', pbipPath: 'x.pbip', reportDir: 'x.Report', modelDir: 'x.SemanticModel' };
  const close = vi.fn(async () => {});
  const engine: Engine = { exec: async () => {}, query: async () => [], registerFile: async () => {}, close };
  await expect(loadProject(files, project, engine, async () => null, noProgress)).rejects.toThrow(/No TMDL files/);
  expect(close).toHaveBeenCalledOnce();
});

/** A table whose single int column `v` is read from the CSV at `path`. */
const csvTable = (name: string, path: string) => `table ${name}

	column v
		dataType: int64
		sourceColumn: v

	partition ${name} = m
		mode: import
		source =
				let
				    Source = Csv.Document(File.Contents("${path}"),[Delimiter=",", Columns=1, Encoding=65001, QuoteStyle=QuoteStyle.None]),
				    H = Table.PromoteHeaders(Source, [PromoteAllScalars=true]),
				    C = Table.TransformColumnTypes(H,{{"v", Int64.Type}})
				in
				    C
`;

test('sameNamedFilesInDifferentFoldersStayApart', async () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const base = await withEdited(`${MODEL_DEF}/model.tmdl`, (t) => `${t}\nref table A\nref table B\nref table C\n`, {
    [`${MODEL_DEF}/tables/A.tmdl`]: enc(csvTable('A', 'C:\\d\\2015\\x.csv')),
    [`${MODEL_DEF}/tables/B.tmdl`]: enc(csvTable('B', 'C:\\d\\2016\\x.csv')),
    [`${MODEL_DEF}/tables/C.tmdl`]: enc(csvTable('C', 'C:\\d\\2015\\x.csv')),
    'data/2015/x.csv': enc('v\n1\n'),
    'data/2016/x.csv': enc('v\n2\n'),
  });
  const [project] = await findPbipProjects(base);
  const loaded = await loadProject(base, project, await newEngine(), async () => null, noProgress);
  const sum = async (t: string) => Number((await loaded.engine.query(`SELECT SUM(v) AS s FROM "${t}"`))[0].s);
  expect([await sum('A'), await sum('B'), await sum('C')]).toEqual([1, 2, 1]);
});

test('failedCastMakesTableUnsupported', async () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const decimalTable = csvTable('D', 'C:\\d\\x.csv').replace('int64', 'double').replace('Int64.Type', 'type number');
  const files = await withEdited(`${MODEL_DEF}/model.tmdl`, (t) => `${t}\nref table D\n`, {
    [`${MODEL_DEF}/tables/D.tmdl`]: enc(decimalTable),
    'data/x.csv': enc('v\n"1,234"\n5\n'),
  });
  const [project] = await findPbipProjects(files);
  const loaded = await loadProject(files, project, await newEngine(), async () => null, noProgress);
  const entry = loaded.model.unsupported.find((u) => u.where === 'table D');
  expect(entry?.reason).toContain('could not be converted');
  expect(loaded.issues.filter((i) => i.where === 'table D')).toHaveLength(1);
  const { SqlCompiler } = await import('../../src/dax/compile');
  expect(() => new SqlCompiler(loaded.model).resolveTable('D')).toThrow(/could not be converted/);
});

test('aWrongDataFileIsNamedPlainlyAndNotRemembered', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const forget = vi.fn(async () => {});
  const wrong = new TextEncoder().encode('City,People\r\nPune,3\r\n');
  const loaded = await loadProject(files, project, await newEngine(), async () => ({ size: wrong.length, read: async () => wrong, forget }), noProgress);
  expect(loaded.layoutOnly).toBe(true);
  expect(loaded.issues[0].reason).toMatch(/^The data file has no column ".+", which this report uses\. It may be the wrong file/);
  expect(forget).toHaveBeenCalled();
});

test('aRightDataFileStaysRemembered', async () => {
  const files = await withExtra({});
  const [project] = await findPbipProjects(files);
  const forget = vi.fn(async () => {});
  const bytes = await sample();
  const loaded = await loadProject(files, project, await newEngine(), async () => ({ size: bytes.length, read: async () => bytes, forget }), noProgress);
  expect(loaded.layoutOnly).toBe(false);
  expect(forget).not.toHaveBeenCalled();
});

test('anOlderModelFormatIsExplained', async () => {
  const files = memoryProjectFiles({ 'x.SemanticModel/model.bim': '{}' });
  const project = { name: 'x', pbipPath: 'x.pbip', reportDir: 'x.Report', modelDir: 'x.SemanticModel' };
  await expect(loadProject(files, project, await newEngine(), async () => null, noProgress)).rejects.toThrow(/older format \(model\.bim\).*TMDL/);
});
