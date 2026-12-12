import { sqlIdent, type Engine } from '../engine/engine';
import type { ColumnStats } from '../builder/suggest';

/** For each column: how many different values it has, and the share of rows holding its commonest one. */
export async function columnStats(engine: Engine, table: string, columns: string[]): Promise<ColumnStats> {
  const out: ColumnStats = {};
  for (const c of columns) {
    const [row] = await engine.query(
      `SELECT COUNT(k) AS d, MAX(n) * 1.0 / SUM(n) AS s FROM (SELECT ${sqlIdent(c)} AS k, COUNT(*) AS n FROM ${sqlIdent(table)} GROUP BY 1)`);
    out[c] = { distinct: Number(row.d), topShare: Number(row.s ?? 0) };
  }
  return out;
}
