/** The visual types a built report can hold. */
export type BuilderVisualType =
  | 'clusteredBarChart' | 'clusteredColumnChart' | 'lineChart' | 'areaChart'
  | 'pieChart' | 'donutChart' | 'scatterChart'
  | 'card' | 'tableEx' | 'slicer' | 'textbox';

/**
 * A field well of a visual type. `accepts`: 'column' takes a column (a grouping: axis, legend, slicer field);
 * 'value' takes a measure or an aggregated column (a column added here is aggregated: Sum for numbers, else Count);
 * 'any' (table columns) takes both, and a number column added here is summed. `max` caps the fields (a full
 * single-field well is replaced when another field is added).
 */
export interface RoleSpec { role: string; label: string; accepts: 'column' | 'value' | 'any'; max?: number }

const CHART: RoleSpec[] = [
  { role: 'Category', label: 'X axis', accepts: 'column', max: 1 },
  { role: 'Y', label: 'Y axis', accepts: 'value' },
  { role: 'Series', label: 'Legend', accepts: 'column', max: 1 },
];
const PIE: RoleSpec[] = [
  { role: 'Category', label: 'Legend', accepts: 'column', max: 1 },
  { role: 'Y', label: 'Values', accepts: 'value', max: 1 },
];

/** Which field may go in which well, per visual type, in the order the wells are shown. */
export const ROLE_SPEC: Record<BuilderVisualType, RoleSpec[]> = {
  clusteredBarChart: CHART,
  clusteredColumnChart: CHART,
  lineChart: CHART,
  areaChart: CHART,
  pieChart: PIE,
  donutChart: PIE,
  scatterChart: [
    { role: 'X', label: 'X axis', accepts: 'value', max: 1 },
    { role: 'Y', label: 'Y axis', accepts: 'value', max: 1 },
    { role: 'Category', label: 'Details', accepts: 'column', max: 1 },
  ],
  card: [{ role: 'Values', label: 'Value', accepts: 'value', max: 1 }],
  tableEx: [{ role: 'Values', label: 'Columns', accepts: 'any' }],
  slicer: [{ role: 'Values', label: 'Field', accepts: 'column', max: 1 }],
  textbox: [],
};

/** The types in the order the Visualizations pane lists them, with their names. */
export const VISUAL_TYPES: { type: BuilderVisualType; label: string }[] = [
  { type: 'clusteredBarChart', label: 'Bar chart' },
  { type: 'clusteredColumnChart', label: 'Column chart' },
  { type: 'lineChart', label: 'Line chart' },
  { type: 'areaChart', label: 'Area chart' },
  { type: 'pieChart', label: 'Pie chart' },
  { type: 'donutChart', label: 'Donut chart' },
  { type: 'scatterChart', label: 'Scatter chart' },
  { type: 'card', label: 'Card' },
  { type: 'tableEx', label: 'Table' },
  { type: 'slicer', label: 'Slicer' },
  { type: 'textbox', label: 'Text box' },
];

/** Which Format options apply to a type. */
export interface FormatSpec { title: boolean; dataLabels: boolean; color: boolean; sort: boolean }
const chartFormat: FormatSpec = { title: true, dataLabels: true, color: true, sort: true };
export const FORMAT_SPEC: Record<BuilderVisualType, FormatSpec> = {
  clusteredBarChart: chartFormat,
  clusteredColumnChart: chartFormat,
  lineChart: chartFormat,
  areaChart: chartFormat,
  pieChart: { title: true, dataLabels: true, color: false, sort: true },
  donutChart: { title: true, dataLabels: true, color: false, sort: true },
  scatterChart: { title: true, dataLabels: true, color: true, sort: false },
  card: { title: true, dataLabels: false, color: false, sort: false },
  tableEx: { title: true, dataLabels: false, color: false, sort: true },
  slicer: { title: true, dataLabels: false, color: false, sort: false },
  textbox: { title: false, dataLabels: false, color: false, sort: false },
};

export const isBuilderType = (t: string): t is BuilderVisualType => Object.prototype.hasOwnProperty.call(ROLE_SPEC, t);

/** Charts whose Legend (Series) well splits the one Y value into series. */
export const LEGEND_CHARTS: ReadonlySet<string> = new Set(['clusteredBarChart', 'clusteredColumnChart', 'lineChart', 'areaChart']);
