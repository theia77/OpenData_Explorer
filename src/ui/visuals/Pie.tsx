import type { Literal } from '../../report/types';
import { sameLiteral } from '../interaction';
import { seriesColorOf, type SeriesKey } from '../../builder/format';
import { boolProp, numProp, strProp, themeColor } from '../theme';
import { DIMMED, EChart, escapeHtml, highlightOnClick, legendOption, valueText, legendPosition, px } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, labelFormat, roleItems, scaleMaxOf, useVisualData, type ReadyData } from './useVisualData';

export interface PieModel {
  slices: { category: Literal; name: string; value: number; label: string; color: string; selected: boolean; key: SeriesKey }[];
  /** Some slice is selected (this chart is the highlight's source): the others are dimmed. */
  anySelected: boolean;
}

/**
 * The slices of a pie or donut chart: one per category, in the query's order (largest first by default), or the reason
 * it cannot be drawn exactly: a negative or non-numeric value has no slice, and two categories that show as the same
 * text could not be told apart.
 */
export function pieModel(props: VisualProps, data: ReadyData): PieModel | { unsupported: string } {
  const { project, visual, grouping } = props;
  const kind = visual.type === 'donutChart' ? 'donut' : 'pie';
  const [cat] = roleItems(data.spec, 'Category');
  const [y] = roleItems(data.spec, 'Y');
  if (!cat || !y) return { unsupported: `${kind} chart without a legend field and a value` };
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return fmt;
  const rows = data.result.rows;
  const values = rows.map((r) => r[y.key] ?? null);
  if (values.some((v) => v !== null && typeof v !== 'number')) return { unsupported: `${kind} chart values that are not numbers` };
  const negative = values.filter((v) => typeof v === 'number' && v < 0).length;
  if (negative) return { unsupported: `negative values in a ${kind} chart (${negative})` };
  const catFs = fieldFormat(project.model, cat.field);
  const fs = fieldFormat(project.model, y.field);
  const scaleMax = scaleMaxOf(values);
  const slices: PieModel['slices'] = [];
  try {
    rows.forEach((r, i) => {
      const v = values[i];
      if (v === null) return; // the query keeps no row whose value is BLANK; nothing to draw
      const category = r[cat.key] ?? null;
      slices.push({
        category,
        name: valueText(category, catFs, grouping),
        value: v as number,
        label: fmt(v, fs, scaleMax),
        key: { table: cat.field.table, column: cat.field.name, value: category },
        color: seriesColorOf(visual.objects, { table: cat.field.table, column: cat.field.name, value: category }) ?? themeColor(project.report.theme, i),
        selected: data.selected?.some((s) => sameLiteral(s, category)) ?? false,
      });
    });
  } catch (e) {
    return { unsupported: e instanceof Error ? e.message : String(e) };
  }
  if (new Set(slices.map((s) => s.name)).size !== slices.length) return { unsupported: 'two categories that show as the same text' };
  return { slices, anySelected: slices.some((s) => s.selected) };
}

/** Pie and donut charts: a slice per legend value, labelled with its value; clicking a slice highlights it. */
export function Pie(props: VisualProps) {
  // Another visual's highlight arrives as a filter; the source keeps all slices, the selected ones emphasised.
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = pieModel(props, data);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;

  const objs = props.visual.objects;
  const label = props.project.report.theme.textClasses.label ?? {};
  const legend = legendOption(props, m.slices.map((s) => s.name));
  const donut = props.visual.type === 'donutChart';
  const option = {
    animation: false,
    // Our own text: ECharts' default pie tooltip adds a rounded percentage of its own.
    tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => `${escapeHtml(m.slices[p.dataIndex].name)}: ${escapeHtml(m.slices[p.dataIndex].label)}` },
    ...(legend ? { legend } : {}),
    series: [{
      type: 'pie',
      radius: donut ? ['42%', '68%'] : [0, '68%'],
      center: !legend ? ['50%', '50%'] : legendPosition(props) === 'Right' ? ['38%', '50%'] : ['50%', legendPosition(props) === 'Bottom' ? '45%' : '55%'],
      data: m.slices.map((s) => ({
        name: s.name,
        value: s.value,
        itemStyle: { color: s.color, opacity: m.anySelected && !s.selected ? DIMMED : 1 },
      })),
      label: {
        show: boolProp(objs, 'labels', 'show') ?? true,
        color: strProp(objs, 'labels', 'color') ?? label.color,
        fontSize: px(numProp(objs, 'labels', 'fontSize') ?? label.fontSize),
        formatter: (p: { dataIndex: number }) => m.slices[p.dataIndex].label,
      },
    }],
  };
  return <EChart option={option} onClick={highlightOnClick(props, data.spec, m.slices.map((s) => s.category))} />;
}
