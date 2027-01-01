import { expect, test } from 'vitest';
import { loadModel } from '../../src/model/load';
import { memoryProjectFiles } from '../../src/project/files';

const model = (table: string) => loadModel(memoryProjectFiles({ 'M/definition/model.tmdl': 'model Model\n', 'M/definition/tables/D.tmdl': table }), 'M');

test('a table marked as a date table in Power BI is known as one, by its key', async () => {
  const marked = 'table D\n\tdataCategory: Time\n\n\tcolumn Day\n\t\tdataType: dateTime\n\t\tisKey\n\t\tsourceColumn: Day\n';
  expect((await model(marked)).tables[0].dateColumn).toBe('Day');
  expect((await model(marked.replace('\tdataCategory: Time\n', ''))).tables[0].dateColumn).toBeUndefined();
});
