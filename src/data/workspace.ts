import type { LoadedProject } from '../app/loadProject';
import { datasetModel, type Dataset } from './dataset';

/** A LoadedProject for an imported dataset: model from datasetModel, the dataset's built report and engine, issues = model.unsupported. */
export function datasetProject(ds: Dataset, name: string): LoadedProject {
  const model = datasetModel(ds);
  return {
    project: { name, pbipPath: '', reportDir: '', modelDir: '' },
    model,
    report: ds.report,
    engine: ds.engine,
    issues: model.unsupported,
    layoutOnly: false,
    dataset: ds,
  };
}

export const IMPORT_EXTENSIONS = ['.csv', '.xlsx'];

export function importKind(fileName: string): 'csv' | 'xlsx' | 'xls' | 'other' {
  const n = fileName.toLowerCase();
  if (n.endsWith('.csv')) return 'csv';
  if (n.endsWith('.xlsx')) return 'xlsx';
  if (n.endsWith('.xls')) return 'xls';
  return 'other';
}
