import { expect, test } from 'vitest';
import { findPbipProjects } from '../../src/project/pbip';
import { memoryProjectFiles } from '../../src/project/files';
import { fixtureFiles } from '../helpers/fixtureFiles';

test('findsReferenceProject', async () => {
  const p = await findPbipProjects(await fixtureFiles('tests/fixtures/parcel'));
  expect(p).toEqual([{ name: 'Parcel_Delay_Report', pbipPath: 'Parcel_Delay_Report.pbip',
    reportDir: 'Parcel_Delay_Report.Report', modelDir: 'Parcel_Delay_Report.SemanticModel' }]);
});

test('findsProjectInSubfolder', async () => {
  const files = memoryProjectFiles({
    'dashboard/X.pbip': JSON.stringify({ version: '1.0', artifacts: [{ report: { path: 'X.Report' } }] }),
    'dashboard/X.Report/definition.pbir': JSON.stringify({
      version: '4.0', datasetReference: { byPath: { path: '../X.SemanticModel' } } }),
    'dashboard/X.SemanticModel/definition.pbism': '{}',
    'data/a.csv': 'x',
  });
  expect(await findPbipProjects(files)).toEqual([{ name: 'X', pbipPath: 'dashboard/X.pbip',
    reportDir: 'dashboard/X.Report', modelDir: 'dashboard/X.SemanticModel' }]);
});

test('noPbipReturnsEmpty', async () => {
  expect(await findPbipProjects(memoryProjectFiles({ 'a.csv': 'x' }))).toEqual([]);
});
