import type { QueryResult } from '../dax/evaluator';
import type { Literal } from '../report/types';
import { groupKey } from './series';
import type { VisualSpec } from './visualQuery';

/** One row header of a matrix, with its values for each column and for the row's total. */
export interface MatrixNode {
  /** Unique in the matrix: the values of the headers down to this one. */
  id: string;
  value: Literal;
  /** 0 for the outermost row field. */
  depth: number;
  children: MatrixNode[];
  /** By column index, or 'total': one value per value field. */
  cells: Map<number | 'total', Literal[]>;
}
/** `root` holds the grand totals; `columns` are the column field's values in order (none without a column field). */
export interface MatrixModel { columns: Literal[]; root: MatrixNode }

/**
 * Puts a matrix's query results together. Every subtotal is the answer of its own query, never a sum of the rows under
 * it: an average or a distinct count of a group is not the sum of its parts. `levels` are the results of
 * spec.matrix.levels, in that order; `result` is the innermost level.
 */
export function matrixModel(spec: VisualSpec, result: QueryResult, levels: QueryResult[]): MatrixModel {
  const depth = spec.roles.Rows?.length ?? 0;
  const hasColumns = (spec.roles.Columns?.length ?? 0) > 0;
  const values = (spec.roles.Values ?? []).map((v) => v.key);
  const all = [
    ...(spec.matrix?.levels ?? []).map((l, i) => ({ rows: l.rows, cols: l.cols, result: levels[i] })),
    { rows: depth, cols: hasColumns, result },
  // The totals set the order of the headers, so they go first.
  ].sort((a, b) => a.rows - b.rows || Number(a.cols) - Number(b.cols));

  const root: MatrixNode = { id: '', value: null, depth: -1, children: [], cells: new Map() };
  const nodes = new Map<string, MatrixNode>([['', root]]);
  const columns: Literal[] = [];
  const columnIndex = new Map<string, number>();
  for (const level of all) {
    for (const row of level.result.rows) {
      let node = root;
      for (let i = 0; i < level.rows; i++) {
        const value = row[`g${i}`] ?? null;
        const id = `${node.id}\u0000${groupKey(value)}`;
        let next = nodes.get(id);
        if (!next) {
          next = { id, value, depth: i, children: [], cells: new Map() };
          nodes.set(id, next);
          node.children.push(next);
        }
        node = next;
      }
      let at: number | 'total' = 'total';
      if (level.cols) {
        const value = row[`g${level.rows}`] ?? null;
        const key = groupKey(value);
        at = columnIndex.get(key) ?? columns.push(value) - 1;
        columnIndex.set(key, at);
      }
      node.cells.set(at, values.map((k) => row[k] ?? null));
    }
  }
  return { columns, root };
}
