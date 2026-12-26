import type { TmdlDocument } from '../tmdl/parse';

export type DataType = 'int64' | 'double' | 'decimal' | 'string' | 'boolean' | 'dateTime';

export interface Column {
  table: string;
  name: string;
  dataType: DataType;
  sourceColumn?: string;
  expression?: string;
  summarizeBy: string;
  formatString?: string;
  sortByColumn?: string;
  isHidden: boolean;
}
export interface Measure { table: string; name: string; expression: string; formatString?: string }
export type Partition =
  | { kind: 'm'; expression: string }
  | { kind: 'calculated'; expression: string }
  | { kind: 'other'; raw: string };
export interface Table { name: string; columns: Column[]; measures: Measure[]; partitions: Partition[]; /** Marked as a date table: the column with each of its days. */ dateColumn?: string }
export interface Relationship {
  name: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  crossFilter: 'single' | 'both';
  isActive: boolean;
}
export interface UnsupportedItem { where: string; reason: string }
export interface Model {
  culture: string;
  sourceQueryCulture: string;
  /** The model's valueFilterBehavior, lower case; 'automatic' when not declared. Only 'independent' is fully modelled. */
  valueFilterBehavior: string;
  tables: Table[];
  relationships: Relationship[];
  unsupported: UnsupportedItem[];
  docs: TmdlDocument[];
  /** Totals without a format of their own get thousands separators (a built report whose digits were chosen). */
  groupTotals?: boolean;
}
