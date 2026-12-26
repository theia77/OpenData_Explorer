import type { FC } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import type { Grouping } from '../../format/format';
import type { InteractionState } from '../../query/visualQuery';
import type { Page, Visual } from '../../report/types';
import type { InteractionAction } from '../interaction';
import { BarColumn } from './BarColumn';
import { Card } from './Card';
import { Element } from './Element';
import { Kpi } from './Kpi';
import { Line } from './Line';
import { Matrix } from './Matrix';
import { Pie } from './Pie';
import { Scatter } from './Scatter';
import { Slicer } from './Slicer';
import { Stacked } from './Stacked';
import { TableEx } from './TableEx';
import { Textbox } from './Textbox';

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
};

/** Drawn only in reports built here: a Power BI file's own shapes and buttons have more settings than these draw. */
export const elementRegistry: Record<string, FC<VisualProps>> = {
  shape: Element,
  image: Element,
  actionButton: Element,
};
