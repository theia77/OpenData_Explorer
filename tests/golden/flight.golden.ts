/**
 * Expected display strings of the reference report, unfiltered, Indian grouping, as Power BI rendered them in
 * C:\Users\HP\flight-delay-diagnostic\dashboard\{overview,airlines_airports,delay_propagation}.png.
 * Never edit a value to make a test pass; only a transcription error confirmed against the PNG may be corrected.
 */

import { existsSync, promises as fs } from 'node:fs';
import { fixtureFiles } from '../helpers/fixtureFiles';
import { createNodeEngine } from '../helpers/nodeEngine';
import { findPbipProjects } from '../../src/project/pbip';
import { loadModel } from '../../src/model/load';
import { loadReport } from '../../src/report/load';
import { decodeForDuckDb, planPartition } from '../../src/m/toSql';
import { materializeCalculated } from '../../src/dax/calculated';
import type { Engine } from '../../src/engine/engine';
import type { Model } from '../../src/model/types';
import type { Report } from '../../src/report/types';

/** Card visual name → displayed value. */
export const CARDS: Record<string, Record<string, string>> = {
  overview: {
    overview_kpi_operated: '4,69,717',
    overview_kpi_delayed: '96,772',
    overview_kpi_rate: '20.60%',
    overview_kpi_avgdelay: '62.6',
    overview_kpi_cancel: '1.68%',
  },
  delay_propagation: {
    delay_propagation_kpi_cascade: '35,151',
    delay_propagation_kpi_after_delayed: '70.5%',
    delay_propagation_kpi_after_ontime: '11.4%',
    delay_propagation_kpi_late_share: '41.9%',
  },
};

/** Bar/column chart visual name → [category, data label] in display order. */
export const CHARTS: Record<string, Record<string, [string, string][]>> = {
  overview: {
    overview_airlines: [
      ['Spirit Air Lines', '29.95%'],
      ['JetBlue Airways', '29.45%'],
      ['Virgin America', '28.12%'],
      ['Skywest Airlines Inc.', '24.53%'],
      ['Frontier Airlines Inc.', '24.06%'],
      ['Southwest Airlines Co.', '22.49%'],
      ['United Air Lines Inc.', '20.43%'],
      ['Atlantic Southeast Airlines', '19.56%'],
      ['American Airlines Inc.', '19.20%'],
      ['Delta Air Lines Inc.', '16.03%'],
      ['American Eagle Airlines Inc.', '16.02%'],
      ['Alaska Airlines Inc.', '13.85%'],
      ['Hawaiian Airlines Inc.', '6.94%'],
    ],
    overview_causes: [
      ['Late Aircraft', '2.5M'],
      ['Airline', '1.9M'],
      ['Air System', '1.3M'],
      ['Weather', '0.3M'],
      ['Security', '0.0M'],
    ],
  },
  airlines_airports: {
    aa_airports_rate: [
      ['HPN', '31.16%'],
      ['JFK', '29.39%'],
      ['OAK', '29.35%'],
      ['LGB', '29.12%'],
      ['SFO', '27.64%'],
      ['GEG', '26.01%'],
      ['RNO', '25.91%'],
      ['DEN', '25.89%'],
    ],
    aa_airports_count: [
      ['ATL', '5.5K'],
      ['ORD', '5.5K'],
      ['DEN', '4.5K'],
      ['LAX', '4.0K'],
      ['DFW', '3.8K'],
      ['SFO', '3.7K'],
      ['LAS', '2.7K'],
      ['PHX', '2.7K'],
    ],
  },
  delay_propagation: {
    dp_cascade: [
      ['Previous flight delayed', '70.45%'],
      ['Previous flight not delayed', '11.43%'],
    ],
  },
};

/** aa_airline_table: Airline, Flights, Delay rate, Avg delay when delayed (min), Cancellation rate; sorted by Delay rate ascending. */
export const AIRLINE_TABLE = {
  header: ['Airline', 'Flights', 'Delay rate', 'Avg delay when delayed (min)', 'Cancellation rate'],
  rows: [
    ['Hawaiian Airlines Inc.', '6,255', '6.94%', '42.9', '0.08%'],
    ['Alaska Airlines Inc.', '14,310', '13.85%', '48.6', '0.64%'],
    ['American Eagle Airlines Inc.', '20,091', '16.02%', '64.2', '3.83%'],
    ['Delta Air Lines Inc.', '70,288', '16.03%', '69.1', '0.26%'],
    ['American Airlines Inc.', '75,078', '19.20%', '58.7', '1.67%'],
    ['Atlantic Southeast Airlines', '42,430', '19.56%', '67.8', '3.44%'],
    ['United Air Lines Inc.', '42,554', '20.43%', '79.4', '1.81%'],
    ['Southwest Airlines Co.', '1,05,569', '22.49%', '52.3', '1.51%'],
    ['Frontier Airlines Inc.', '8,018', '24.06%', '75.0', '1.05%'],
    ['Skywest Airlines Inc.', '45,984', '24.53%', '66.0', '2.93%'],
    ['Virgin America', '5,470', '28.12%', '68.4', '0.80%'],
    ['JetBlue Airways', '23,197', '29.45%', '65.0', '0.28%'],
    ['Spirit Air Lines', '10,473', '29.95%', '57.1', '1.71%'],
  ],
  total: ['Total', '4,69,717', '20.60%', '62.6', '1.68%'],
};

/** With the overview airline slicer set to Delta Air Lines Inc. (values from the aa_airline_table row). */
export const SLICER_SPOT_CHECK = {
  slicer: 'overview_slicer_airline',
  selection: 'Delta Air Lines Inc.',
  cards: { overview_kpi_rate: '16.03%', overview_kpi_operated: '70,288' },
};

// ---------------------------------------------------------------------------------------------------------------
// Test helper: the reference project with the full CSV loaded into a Node DuckDB engine.


export const FLIGHT_CSV = process.env.OPENDATA_FLIGHT_CSV ?? String.raw`C:\Users\HP\flight-delay-diagnostic\data\flights_dec2015_clean.csv`;
export const hasFlightCsv = existsSync(FLIGHT_CSV);

export interface LoadDiagnostics {
  /** Per table: columns whose non-empty source text failed TRY_CAST, with counts. */
  castFailures: Record<string, { column: string; failed: number }[]>;
  calculatedFailures: { where: string; reason: string }[];
  loadMs: number;
}

/** Loads the reference PBIP from tests/fixtures/flight, with every CSV need served by the full reference CSV. */
export async function loadReferenceIntoEngine(): Promise<{
  engine: Engine & { close(): Promise<void> }; model: Model; report: Report; diagnostics: LoadDiagnostics;
}> {
  const start = performance.now();
  const files = await fixtureFiles('tests/fixtures/flight');
  const [project] = await findPbipProjects(files);
  const model = await loadModel(files, project.modelDir);
  const report = await loadReport(files, project.reportDir);
  const engine = await createNodeEngine();
  const castFailures: LoadDiagnostics['castFailures'] = {};
  for (const t of model.tables) {
    const plan = planPartition(t);
    if (!plan.ok) {
      if (t.partitions[0]?.kind !== 'calculated') throw new Error(`table ${t.name}: ${plan.reason}`);
      continue;
    }
    const registered = new Map<string, string>();
    for (const need of plan.needs) {
      const bytes = new Uint8Array(await fs.readFile(FLIGHT_CSV));
      await engine.registerFile(need.fileName, decodeForDuckDb(bytes, need.encoding));
      registered.set(need.originalPath, need.fileName);
    }
    for (const sql of plan.sql(registered)) await engine.exec(sql);
    if (plan.castCheckSql) {
      const rows = await engine.query(plan.castCheckSql(registered));
      castFailures[t.name] = rows.map((r) => ({ column: String(r.column), failed: Number(r.failed) }));
    }
    for (const sql of plan.cleanupSql?.() ?? []) await engine.exec(sql);
  }
  const calculatedFailures = await materializeCalculated(engine, model);
  return { engine, model, report, diagnostics: { castFailures, calculatedFailures, loadMs: performance.now() - start } };
}
