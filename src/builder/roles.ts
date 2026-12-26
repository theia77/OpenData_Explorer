/** The visual types a built report can hold. */
export type BuilderVisualType =
  | 'clusteredBarChart' | 'clusteredColumnChart' | 'lineChart' | 'areaChart'
  | 'barChart' | 'columnChart' | 'hundredPercentStackedBarChart' | 'hundredPercentStackedColumnChart'
  | 'lineClusteredColumnComboChart' | 'lineStackedColumnComboChart'
  | 'pieChart' | 'donutChart' | 'scatterChart'
  | 'card' | 'kpi' | 'tableEx' | 'pivotTable' | 'slicer' | 'textbox'
  | ElementType;

/** What a page holds besides data (src/builder/elements.ts). */
export type ElementType = 'shape' | 'image' | 'actionButton';

/**
 * A field well of a visual type. `accepts`: 'column' takes a column (a grouping: axis, legend, slicer field);
 * 'value' takes a measure or an aggregated column (a column added here is aggregated: Sum for numbers, else Count);
 * 'any' (table columns) takes both, and a number column added here is summed. `max` caps the fields (a full
 * single-field well is replaced when another field is added).
 */
export interface RoleSpec { role: string; label: string; accepts: 'column' | 'value' | 'any'; max?: number }

/** An axis with several fields shows one at a time: the others are drilled to (src/query/drill.ts). */
export const DRILL_LEVELS = 6;
const CHART: RoleSpec[] = [
  { role: 'Category', label: 'X axis', accepts: 'column', max: DRILL_LEVELS },
  { role: 'Y', label: 'Y axis', accepts: 'value' },
  { role: 'Series', label: 'Legend', accepts: 'column', max: 1 },
];
const COMBO: RoleSpec[] = [
  { role: 'Category', label: 'X axis', accepts: 'column', max: DRILL_LEVELS },
  { role: 'Y', label: 'Column values', accepts: 'value' },
  { role: 'Y2', label: 'Line values', accepts: 'value' },
  { role: 'Series', label: 'Legend', accepts: 'column', max: 1 },
];
const PIE: RoleSpec[] = [
  { role: 'Category', label: 'Legend', accepts: 'column', max: DRILL_LEVELS },
  { role: 'Y', label: 'Values', accepts: 'value', max: 1 },
];

/** Which field may go in which well, per visual type, in the order the wells are shown. */
export const ROLE_SPEC: Record<BuilderVisualType, RoleSpec[]> = {
  clusteredBarChart: CHART,
  clusteredColumnChart: CHART,
  barChart: CHART,
  columnChart: CHART,
  hundredPercentStackedBarChart: CHART,
  hundredPercentStackedColumnChart: CHART,
  lineClusteredColumnComboChart: COMBO,
  lineStackedColumnComboChart: COMBO,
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
  kpi: [
    { role: 'Indicator', label: 'Value', accepts: 'value', max: 1 },
    { role: 'Goal', label: 'Target', accepts: 'value', max: 1 },
    { role: 'TrendLine', label: 'Trend axis', accepts: 'column', max: 1 },
  ],
  pivotTable: [
    { role: 'Rows', label: 'Rows', accepts: 'column' },
    { role: 'Columns', label: 'Columns', accepts: 'column', max: 1 },
    { role: 'Values', label: 'Values', accepts: 'value' },
  ],
  tableEx: [{ role: 'Values', label: 'Columns', accepts: 'any' }],
  slicer: [{ role: 'Values', label: 'Field', accepts: 'column', max: 1 }],
  textbox: [],
  shape: [],
  image: [],
  actionButton: [],
};

/** The types in the order the Visualizations pane lists them, with their names. */
export const VISUAL_TYPES: { type: BuilderVisualType; label: string }[] = [
  { type: 'clusteredBarChart', label: 'Bar chart' },
  { type: 'clusteredColumnChart', label: 'Column chart' },
  { type: 'barChart', label: 'Stacked bar chart' },
  { type: 'columnChart', label: 'Stacked column chart' },
  { type: 'hundredPercentStackedBarChart', label: '100% stacked bar chart' },
  { type: 'hundredPercentStackedColumnChart', label: '100% stacked column chart' },
  { type: 'lineChart', label: 'Line chart' },
  { type: 'areaChart', label: 'Area chart' },
  { type: 'lineClusteredColumnComboChart', label: 'Line and column chart' },
  { type: 'lineStackedColumnComboChart', label: 'Line and stacked column chart' },
  { type: 'pieChart', label: 'Pie chart' },
  { type: 'donutChart', label: 'Donut chart' },
  { type: 'scatterChart', label: 'Scatter chart' },
  { type: 'card', label: 'Card' },
  { type: 'kpi', label: 'KPI' },
  { type: 'tableEx', label: 'Table' },
  { type: 'pivotTable', label: 'Matrix' },
  { type: 'slicer', label: 'Slicer' },
  { type: 'textbox', label: 'Text box' },
];
/** Added from the ribbon's Insert tab only: a chart can't be turned into one, nor one into a chart. */
export const ELEMENT_TYPES: { type: ElementType; label: string }[] = [
  { type: 'shape', label: 'Shape' }, { type: 'image', label: 'Image' }, { type: 'actionButton', label: 'Button' },
];
export const isElement = (t: string): t is ElementType => ELEMENT_TYPES.some((x) => x.type === t);
export const labelOfType = (t: string): string => [...VISUAL_TYPES, ...ELEMENT_TYPES].find((x) => x.type === t)?.label ?? t;

/** Which Format options apply to a type. */
export interface FormatSpec { title: boolean; dataLabels: boolean; color: boolean; sort: boolean }
const chartFormat: FormatSpec = { title: true, dataLabels: true, color: true, sort: true };
export const FORMAT_SPEC: Record<BuilderVisualType, FormatSpec> = {
  clusteredBarChart: chartFormat,
  clusteredColumnChart: chartFormat,
  barChart: chartFormat,
  columnChart: chartFormat,
  hundredPercentStackedBarChart: chartFormat,
  hundredPercentStackedColumnChart: chartFormat,
  lineClusteredColumnComboChart: chartFormat,
  lineStackedColumnComboChart: chartFormat,
  lineChart: chartFormat,
  areaChart: chartFormat,
  pieChart: { title: true, dataLabels: true, color: false, sort: true },
  donutChart: { title: true, dataLabels: true, color: false, sort: true },
  scatterChart: { title: true, dataLabels: true, color: true, sort: false },
  card: { title: true, dataLabels: false, color: false, sort: false },
  kpi: { title: true, dataLabels: false, color: false, sort: false },
  pivotTable: { title: true, dataLabels: false, color: false, sort: true },
  tableEx: { title: true, dataLabels: false, color: false, sort: true },
  slicer: { title: true, dataLabels: false, color: false, sort: false },
  textbox: { title: false, dataLabels: false, color: false, sort: false },
  shape: { title: false, dataLabels: false, color: false, sort: false },
  image: { title: false, dataLabels: false, color: false, sort: false },
  actionButton: { title: false, dataLabels: false, color: false, sort: false },
};

export const isBuilderType = (t: string): t is BuilderVisualType => Object.prototype.hasOwnProperty.call(ROLE_SPEC, t);

/** Charts whose Legend (Series) well splits the one Y value into series. */
export const LEGEND_CHARTS: ReadonlySet<string> = new Set([
  'clusteredBarChart', 'clusteredColumnChart', 'barChart', 'columnChart', 'hundredPercentStackedBarChart',
  'hundredPercentStackedColumnChart', 'lineClusteredColumnComboChart', 'lineStackedColumnComboChart', 'lineChart', 'areaChart',
]);
/** Charts whose columns or bars stand on top of each other. */
export const STACKED_CHARTS: ReadonlySet<string> = new Set([
  'barChart', 'columnChart', 'hundredPercentStackedBarChart', 'hundredPercentStackedColumnChart', 'lineStackedColumnComboChart',
]);
