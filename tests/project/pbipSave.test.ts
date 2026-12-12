import { describe, expect, test } from 'vitest';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { memoryProjectFiles } from '../../src/project/files';
import { loadReport } from '../../src/report/load';
import { diskChanges, duplicateNames, moveLayout, snapshotPages } from '../../src/project/pbipSave';
import { removeVisual } from '../../src/builder/report';

const DIR = 'Parcel_Delay_Report.Report';
async function open() {
  const files = await fixtureFiles('tests/fixtures/parcel');
  const report = await loadReport(files, DIR);
  const original = await snapshotPages(files, DIR);
  return { files, report, original };
}
const json = (s: string) => JSON.parse(s.replace(/^﻿/, ''));

describe('diskChanges', () => {
  test('anUntouchedReportChangesNoFile', async () => {
    const { report, original } = await open();
    expect(diskChanges(original, original, DIR, report, report)).toEqual([]);
  });

  test('aMovedVisualChangesOnlyItsPositionInItsOwnFile', async () => {
    const { report, original } = await open();
    const v = report.pages[0].visuals[0];
    const moved = moveLayout(report, v.name, { x: v.x + 30, y: v.y + 10, width: v.width, height: v.height });
    const changes = diskChanges(original, original, DIR, report, moved);
    expect(changes).toHaveLength(1);
    expect(changes[0].path).toMatch(/\/visuals\/[^/]+\/visual\.json$/);
    const before = json(changes[0].before!);
    const after = json(changes[0].after!);
    expect(after.position).toEqual({ ...before.position, x: v.x + 30, y: v.y + 10 });
    expect({ ...after, position: 0 }).toEqual({ ...before, position: 0 });
  });

  test('sidesThatOnlyCameBackRoundedKeepTheirExactValue', async () => {
    const { report } = await open();
    const name = report.pages[0].visuals[0].name;
    const exact = moveLayout(report, name, { x: 10.4, y: 20.6, width: 425.53, height: 99.5 });
    const nudged = moveLayout(exact, name, { x: 11, y: 21, width: 426, height: 100 });
    const v = nudged.pages[0].visuals.find((x) => x.name === name)!;
    expect([v.x, v.y, v.width, v.height]).toEqual([11, 20.6, 425.53, 99.5]);
  });

  test('movingItBackLeavesTheFilesAsTheyWere', async () => {
    const { report, original } = await open();
    const v = report.pages[0].visuals[0];
    const rect = { x: v.x, y: v.y, width: v.width, height: v.height };
    const back = moveLayout(moveLayout(report, v.name, { ...rect, x: v.x + 5 }), v.name, rect);
    expect(diskChanges(original, original, DIR, report, back)).toEqual([]);
  });

  test('aDeletedVisualRemovesItsFilesAndUndoAfterSavingBringsThemBack', async () => {
    const { report, original } = await open();
    const name = report.pages[0].visuals[0].name;
    const gone = diskChanges(original, original, DIR, report, removeVisual(report, name));
    const file = gone.find((c) => c.path.endsWith('visual.json'))!;
    expect(file.after).toBeNull();
    const disk = new Map(original);
    for (const c of gone) if (c.after === null) disk.delete(c.path); else disk.set(c.path, c.after);
    const again = diskChanges(original, disk, DIR, report, report);
    expect(again.find((c) => c.path === file.path)!.after).toBe(original.get(file.path));
  });

  test('aDeletedVisualLeavesNoInteractionPointingAtIt', async () => {
    const page = { name: 'p', visualInteractions: [{ source: 'a', target: 'b', type: 'NoFilter' }, { source: 'c', target: 'b', type: 'NoFilter' }] };
    const visual = (name: string) => JSON.stringify({ name, position: { x: 0, y: 0, width: 10, height: 10 } });
    const files = memoryProjectFiles({
      'R/definition/report.json': '{}',
      'R/definition/pages/p/page.json': JSON.stringify(page),
      'R/definition/pages/p/visuals/a/visual.json': visual('a'),
      'R/definition/pages/p/visuals/c/visual.json': visual('c'),
    });
    const report = await loadReport(files, 'R');
    const original = await snapshotPages(files, 'R');
    const changes = diskChanges(original, original, 'R', report, removeVisual(report, 'a'));
    const pageChange = changes.find((c) => c.path.endsWith('page.json'))!;
    expect(json(pageChange.after!).visualInteractions).toEqual([{ source: 'c', target: 'b', type: 'NoFilter' }]);
  });

  test('windowsLineEndsAndTheByteOrderMarkAreKept', async () => {
    const text = '﻿{\r\n  "name": "a",\r\n  "position": {\r\n    "x": 0,\r\n    "y": 0,\r\n    "width": 10,\r\n    "height": 10\r\n  }\r\n}\r\n';
    const files = memoryProjectFiles({ 'R/definition/report.json': '{}', 'R/definition/pages/p/page.json': '{"name":"p"}', 'R/definition/pages/p/visuals/a/visual.json': text });
    const report = await loadReport(files, 'R');
    const original = await snapshotPages(files, 'R');
    const [change] = diskChanges(original, original, 'R', report, moveLayout(report, 'a', { x: 7, y: 0, width: 10, height: 10 }));
    expect(change.after).toBe(text.replace('"x": 0', '"x": 7'));
  });

  test('visualNamesUsedTwiceAreReported', async () => {
    const { report } = await open();
    expect(duplicateNames(report)).toEqual([]);
    expect(duplicateNames({ ...report, pages: [report.pages[0], report.pages[0]] }).length).toBeGreaterThan(0);
  });
});
