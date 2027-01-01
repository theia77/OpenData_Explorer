import type { FC } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import type { Grouping } from '../../format/format';
import type { InteractionState } from '../../query/visualQuery';
import type { Page, Visual } from '../../report/types';
import type { InteractionAction } from '../interaction';
import { BarColumn } from './BarColumn';
import { Card } from './Card';
import { MultiRowCard, MultiValueCard } from './Cards';
import { DecompositionTree } from './DecompositionTree';
import { Element } from './Element';
import { Funnel } from './Funnel';
import { GaugeChart } from './GaugeChart';
import { KeyInfluencers } from './KeyInfluencers';
import { Kpi } from './Kpi';
import { Line } from './Line';
import { Matrix } from './Matrix';
import { Narrative } from './Narrative';
import { Pie } from './Pie';
import { PowerBiElement } from './PowerBiElement';
import { Ribbon } from './Ribbon';
import { Scatter } from './Scatter';
import { Slicer } from './Slicer';
import { Stacked } from './Stacked';
import { TableEx } from './TableEx';
import { Textbox } from './Textbox';
import { Treemap } from './Treemap';
import { Waterfall } from './Waterfall';

export interface VisualProps {
  project: LoadedProject;
  page: Page;
  visual: Visual;
  state: InteractionState;
  dispatch: (a: InteractionAction) => void;
  grouping: Grouping;
}

/** Visual type → component. A type not listed here renders a placeholder. */
export const visualRegistry: Record<string, FC<VisualProps>> = {
  card: Card,
  slicer: Slicer,
  clusteredBarChart: BarColumn,
  clusteredColumnChart: BarColumn,
  barChart: Stacked,
  columnChart: Stacked,
  hundredPercentStackedBarChart: Stacked,
  hundredPercentStackedColumnChart: Stacked,
  lineClusteredColumnComboChart: Stacked,
  lineStackedColumnComboChart: Stacked,
  lineChart: Line,
  areaChart: Line,
  pieChart: Pie,
  donutChart: Pie,
  scatterChart: Scatter,
  kpi: Kpi,
  tableEx: TableEx,
  pivotTable: Matrix,
  textbox: Textbox,
  stackedAreaChart: Line,
  hundredPercentStackedAreaChart: Line,
  ribbonChart: Ribbon,
  waterfallChart: Waterfall,
  funnel: Funnel,
  treemap: Treemap,
  gauge: GaugeChart,
  cardVisual: MultiValueCard,
  multiRowCard: MultiRowCard,
  advancedSlicerVisual: Slicer,
  listSlicer: Slicer,
  textSlicer: Slicer,
  keyDriversVisual: KeyInfluencers,
  decompositionTreeVisual: DecompositionTree,
  aiNarratives: Narrative,
};

/** Drawn only in reports built here: a Power BI file's own shapes and buttons have more settings than these draw. */
export const elementRegistry: Record<string, FC<VisualProps>> = {
  shape: Element,
  image: Element,
  actionButton: Element,
};

/** The same in a Power BI file, drawn from the settings it keeps. */
export const powerBiElements: Record<string, FC<VisualProps>> = {
  shape: PowerBiElement,
  image: PowerBiElement,
  actionButton: PowerBiElement,
};
