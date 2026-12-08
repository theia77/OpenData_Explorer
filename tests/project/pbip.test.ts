import { expect, test } from 'vitest';
import { findPbipProjects } from '../../src/project/pbip';
import { memoryProjectFiles } from '../../src/project/files';
import { fixtureFiles } from '../helpers/fixtureFiles';

test('findsReferenceProject', async () => {
  const p = await findPbipProjects(await fixtureFiles('tests/fixtures/flight'));
  expect(p).toEqual([{ name: 'Flight_Delay_Diagnostic', pbipPath: 'Flight_Delay_Diagnostic.pbip',
    reportDir: 'Flight_Delay_Diagnostic.Report', modelDir: 'Flight_Delay_Diagnostic.SemanticModel' }]);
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
