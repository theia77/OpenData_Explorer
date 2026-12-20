import {
  CalendarDays, CaseSensitive, ChartArea, ChartBarBig, ChartColumnBig, ChartLine, ChartPie, ChartScatter, Donut, Hash,
  ListFilter, Sigma, SquareFunction, Table2, ToggleLeft, Type, type AppIcon,
} from '../icons';
import type { BuilderVisualType } from '../../builder/report';
import type { DataType } from '../../model/types';

/** The icon of each visual type, as the Visualizations pane, ribbon and empty visuals show it. */
export const VISUAL_ICONS: Record<BuilderVisualType, AppIcon> = {
  clusteredBarChart: ChartBarBig,
  clusteredColumnChart: ChartColumnBig,
  lineChart: ChartLine,
  areaChart: ChartArea,
  pieChart: ChartPie,
  donutChart: Donut,
  scatterChart: ChartScatter,
  card: Hash,
  tableEx: Table2,
  slicer: ListFilter,
  textbox: Type,
};

/** The icon of a field in the Data pane: Σ for numbers, Aa for text, a calendar for dates, fx for measures. */
export function fieldIcon(kind: 'column' | 'measure', dataType?: DataType): AppIcon {
  if (kind === 'measure') return SquareFunction;
  switch (dataType) {
    case 'int64': case 'double': case 'decimal': return Sigma;
    case 'dateTime': return CalendarDays;
    case 'boolean': return ToggleLeft;
    default: return CaseSensitive;
  }
}
