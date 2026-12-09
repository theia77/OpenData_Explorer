import type { LoadedProject } from '../app/loadProject';
import type { Report } from '../report/types';
import { datasetModel, type Dataset } from './dataset';

export const EMPTY_REPORT: Report = {
  pages: [],
  filters: [],
  theme: { dataColors: [], background: '#FFFFFF', foreground: '#000000', textClasses: {}, raw: {} },
};

/** A LoadedProject for an imported dataset: model from datasetModel, EMPTY_REPORT, the dataset's engine, issues = model.unsupported. */
export function datasetProject(ds: Dataset, name: string): LoadedProject {
  const model = datasetModel(ds);
  return {
    project: { name, pbipPath: '', reportDir: '', modelDir: '' },
    model,
    report: EMPTY_REPORT,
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
