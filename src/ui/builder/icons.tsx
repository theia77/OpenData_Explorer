import {
  Funnel, Waterfall, Treemap, GaugeDial, CardUi, RowCards, ButtonTiles, ListTiles, TextFind, KeyValues, TreeSplit, SlideText,
  ButtonIcon, CalendarDays, CaseSensitive, ChartArea, ChartBarBig, ChartColumnBig, ChartLine, ChartPie, ChartScatter, Donut, Hash,
  Image, ListFilter, Shapes, Sigma, SquareFunction, Table2, TableMatrix, Target, ToggleLeft, Type, type AppIcon,
} from '../icons';
import type { BuilderVisualType } from '../../builder/report';
import type { DataType } from '../../model/types';
import { FullAreas, Ribbons, StackedAreas, FullBars, FullColumns, LineAndColumns, LineAndStack, StackedBars, StackedColumns } from './chartIcons';

/** The icon of each visual type, as the Visualizations pane, ribbon and empty visuals show it. */
export const VISUAL_ICONS: Record<BuilderVisualType, AppIcon> = {
  clusteredBarChart: ChartBarBig,
  clusteredColumnChart: ChartColumnBig,
  barChart: StackedBars,
  columnChart: StackedColumns,
  hundredPercentStackedBarChart: FullBars,
  hundredPercentStackedColumnChart: FullColumns,
  lineClusteredColumnComboChart: LineAndColumns,
  lineStackedColumnComboChart: LineAndStack,
  lineChart: ChartLine,
  areaChart: ChartArea,
  pieChart: ChartPie,
  donutChart: Donut,
  scatterChart: ChartScatter,
  card: Hash,
  kpi: Target,
  tableEx: Table2,
  pivotTable: TableMatrix,
  slicer: ListFilter,
  textbox: Type,
  stackedAreaChart: StackedAreas,
  hundredPercentStackedAreaChart: FullAreas,
  ribbonChart: Ribbons,
  waterfallChart: Waterfall,
  funnel: Funnel,
  treemap: Treemap,
  gauge: GaugeDial,
  cardVisual: CardUi,
  multiRowCard: RowCards,
  advancedSlicerVisual: ButtonTiles,
  listSlicer: ListTiles,
  textSlicer: TextFind,
  keyDriversVisual: KeyValues,
  decompositionTreeVisual: TreeSplit,
  aiNarratives: SlideText,
  shape: Shapes,
  image: Image,
  actionButton: ButtonIcon,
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
