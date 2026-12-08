import type { Engine, Row } from '../engine/engine';
import type { Model } from '../model/types';
import { compileQuery, type VisualQuery } from './compile';
import type { Unsupported } from './context';

/** Row keys: 'g0'…'gN' for the groupBy columns, then the measure keys. */
export interface QueryResult { rows: Row[]; totals?: Row }

export interface Evaluator { evaluate(q: VisualQuery): Promise<QueryResult | Unsupported> }

export class SqlEvaluator implements Evaluator {
  constructor(private engine: Engine, private model: Model) {}

  async evaluate(q: VisualQuery): Promise<QueryResult | Unsupported> {
    const compiled = compileQuery(this.model, q);
    if ('unsupported' in compiled) return compiled;
    const rows = await this.engine.query(compiled.sql);
    if (compiled.totalsSql === undefined) return { rows };
    const [totals] = await this.engine.query(compiled.totalsSql);
    return { rows, totals };
  }
}
