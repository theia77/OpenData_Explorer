import type { FC } from 'react';
import type { LoadedProject } from '../../app/loadProject';
import type { Grouping } from '../../format/format';
import type { InteractionState } from '../../query/visualQuery';
import type { Page, Visual } from '../../report/types';
import type { InteractionAction } from '../interaction';
import { BarColumn } from './BarColumn';
import { Card } from './Card';
import { Line } from './Line';
import { Pie } from './Pie';
import { Scatter } from './Scatter';
import { Slicer } from './Slicer';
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
  lineChart: Line,
  areaChart: Line,
  pieChart: Pie,
  donutChart: Pie,
  scatterChart: Scatter,
  tableEx: TableEx,
  textbox: Textbox,
};
