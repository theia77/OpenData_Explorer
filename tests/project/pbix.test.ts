import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { openPbix } from '../../src/project/pbix';
import { loadReport } from '../../src/report/load';
import { loadPbixProject, PBIX_LAYOUT_ONLY_MESSAGE } from '../../src/app/loadProject';

const FIXTURE = 'tests/fixtures/flight/Flight_Delay_Diagnostic.Report';

async function pbixOf(entries: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [k, v] of Object.entries(entries)) zip.file(k, v);
  return zip.generateAsync({ type: 'uint8array' });
}

async function fixtureDefinitionAsPbix(): Promise<Uint8Array> {
  const files = await fixtureFiles(FIXTURE);
  const entries: Record<string, Uint8Array> = {};
  for (const p of files.list().filter((q) => q.startsWith('definition/'))) entries[`Report/${p}`] = await files.read(p);
  entries['DataModel'] = new Uint8Array([1, 2, 3]);
  return pbixOf(entries);
}

describe('openPbix', () => {
  it('pbirZipLoadsReport', async () => {
    const opened = await openPbix(await fixtureDefinitionAsPbix());
    if ('legacy' in opened) throw new Error('expected PBIR');
    expect(opened.reportDir).toBe('Report');
    const report = await loadReport(opened.files, opened.reportDir);
    expect(report.pages).toHaveLength(3);
    expect(await opened.files.size('DataModel')).toBe(3);
  });

  it('legacyLayoutMessage', async () => {
    const opened = await openPbix(await pbixOf({ 'Report/Layout': 'x', DataModel: 'y' }));
    expect(opened).toEqual({ legacy: true });
  });

  it('notAZipRejected', async () => {
    await expect(openPbix(new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]))).rejects.toThrow('Not a .pbix file');
  });

  it('zipWithoutReportRejected', async () => {
    await expect(openPbix(await pbixOf({ 'Other/file.txt': 'x' }))).rejects.toThrow('Not a .pbix file');
  });

  it('entriesStayInsideRoot', async () => {
    // JSZip already strips `..` segments on load; joinPath is the second guard.
    const opened = await openPbix(await pbixOf({ 'Report/definition/report.json': '{}', '../evil.txt': 'x' }));
    if ('legacy' in opened) throw new Error('expected PBIR');
    expect(opened.files.list().some((p) => p.split('/').includes('..'))).toBe(false);
  });
});

describe('loadPbixProject', () => {
  it('givesLayoutOnlyProjectWithEmptyModel', async () => {
    const opened = await openPbix(await fixtureDefinitionAsPbix());
    if ('legacy' in opened) throw new Error('expected PBIR');
    const loaded = await loadPbixProject(opened.files, 'Flights');
    expect(loaded.layoutOnly).toBe(true);
    expect(loaded.layoutOnlyReason).toBe(PBIX_LAYOUT_ONLY_MESSAGE);
    expect(PBIX_LAYOUT_ONLY_MESSAGE).toBe(
      "Data isn't readable from .pbix. Open it in Power BI Desktop → File → Save as → Power BI project (.pbip), then open that folder here.",
    );
    expect(loaded.model.tables).toEqual([]);
    expect(loaded.report.pages).toHaveLength(3);
    expect(loaded.project.name).toBe('Flights');
  });
});

const REAL_DIR = 'C:/Users/HP/Microsoft/Power BI Desktop Store App/TempSaves';
// Matched by the id part of the name: the user's file, only ever read.
const REAL = existsSync(REAL_DIR) ? readdirSync(REAL_DIR).find((n) => n.includes('c427ef43-79c6-441f-92f1-0649eb01ef6b')) : undefined;
describe.skipIf(REAL === undefined)('real .pbix (read-only)', () => {
  it('opensWithoutWriting', async () => {
    const opened = await openPbix(new Uint8Array(readFileSync(`${REAL_DIR}/${REAL}`)));
    if ('legacy' in opened) {
      console.info('real .pbix format: legacy (Report/Layout)');
      expect(opened).toEqual({ legacy: true });
      return;
    }
    console.info('real .pbix format: PBIR (Report/definition)');
    const report = await loadReport(opened.files, opened.reportDir);
    expect(report.pages.length).toBeGreaterThan(0);
  });
});
