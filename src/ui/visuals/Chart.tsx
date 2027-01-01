/** Draws a bar, column, line or area chart from its data: whole, or split into small multiples. */
import type * as echarts from 'echarts/core';
import type { Row } from '../../engine/engine';
import { takes } from '../../builder/format';
import { objectProp } from '../../report/load';
import { STACKED_AREAS, STACKED_CHARTS } from '../../builder/roles';
import { gridOf, LOWEST, MAX_PANELS, niceScale, splitPanels } from '../../query/smallMultiples';
import type { Literal, Visual } from '../../report/types';
import { boolProp, numProp } from '../theme';
import { chartModel, EChart, legendPosition, px, valueText, type ChartModel } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { WithNotes } from './trendLines';
import { fieldFormat, roleItems, type ReadyData, type VisualData } from './useVisualData';

/** What the small charts of one visual have in common. */
export interface Shared {
  /** The rows of all of them: a colour that follows a value compares it with every small chart's. */
  rows: Row[];
  /** The value axis, unless each has its own. */
  scale?: { min: number; max: number; interval: number };
  /** The largest value on that axis, which its labels take their unit from. */
  axisMax?: number;
  /** The same for the lines of a line and column chart, where they have an axis of their own. */
  lineScale?: { min: number; max: number; interval: number };
  lineMax?: number;
}
export interface Drawn { option: echarts.EChartsCoreOption; onClick?: (dataIndex: number, additive: boolean) => void; notes?: string[] }
export type Draw = (props: VisualProps, data: ReadyData, shared?: Shared) => Drawn | { unsupported: string };

/**
 * Whether this data is a split chart's. The data says so, not the visual: just after a change to its fields, what is
 * shown is still the answer to the question before.
 */
const isSplitData = (data: ReadyData) => data.spec.roles.Rows !== undefined;

export function Chart({ props, data, draw }: { props: VisualProps; data: VisualData; draw: Draw }) {
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  if (isSplitData(data)) return <SmallMultiples props={props} data={data} draw={draw} />;
  const d = draw(props, data);
  if ('unsupported' in d) return <Placeholder reason={d.unsupported} />;
  return <WithNotes notes={d.notes ?? []}><EChart option={d.option} onClick={d.onClick} /></WithNotes>;
}

/** The data of the first small chart of a split one, which has all its series; any other chart's data as it is. */
export function firstPanel(data: ReadyData): ReadyData {
  if (!isSplitData(data) || !data.categories) return data;
  const split = splitPanels(data.spec, data.result, data.categories, data.highlighted, 1, data.lines);
  return 'unsupported' in split || split.panels.length === 0 ? data : { ...data, ...split.panels[0] };
}

const FULL = new Set(['hundredPercentStackedBarChart', 'hundredPercentStackedColumnChart', 'hundredPercentStackedAreaChart']);
/** A 100% chart always runs from 0 to 100%. */
export const hasOwnScale = (type: string) => !FULL.has(type);

/** The lines of a line and column chart have an axis of their own unless that is turned off. */
export const hasLineAxis = (v: Visual) => boolProp(v.objects, 'valueAxis', 'secShow') ?? true;

const LYING = new Set(['clusteredBarChart', 'barChart', 'hundredPercentStackedBarChart']);
/** The most height a small chart asks for to name all its bars. */
const MOST = 220;

const numberAt = (v: Literal | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** The lowest and highest point any of the lines reaches. */
function lineReach(models: ChartModel[]): { min: number; max: number } {
  const all = models.flatMap((m) => m.lines ?? []).flatMap((s) => s.values.map(numberAt));
  return all.reduce((t, v) => ({ min: Math.min(t.min, v), max: Math.max(t.max, v) }), { min: 0, max: 0 });
}

/** The lowest and highest point any of the charts reaches, stacks included and lines left out. */
function reach(type: string, models: ChartModel[]): { min: number; max: number } {
  const stacked = STACKED_CHARTS.has(type) || STACKED_AREAS.has(type);
  let min = 0;
  let max = 0;
  const take = (v: number) => { min = Math.min(min, v); max = Math.max(max, v); };
  for (const m of models) {
    m.categories.forEach((_, i) => {
      const at = m.series.map((s) => numberAt(s.values[i]));
      if (STACKED_AREAS.has(type)) at.reduce((t, v) => { take(t + v); return t + v; }, 0);
      else if (stacked) { take(at.reduce((t, v) => t + Math.max(0, v), 0)); take(at.reduce((t, v) => t + Math.min(0, v), 0)); }
      else { at.forEach(take); m.series.forEach((s) => take(numberAt(s.highlighted?.[i]))); }
    });
  }
  return { min, max };
}

function SmallMultiples({ props, data, draw }: { props: VisualProps; data: ReadyData; draw: Draw }) {
  const { visual, project, grouping } = props;
  const objs = visual.objects;
  if (!data.categories) return <Placeholder reason="small multiples without category totals" />;
  const all = splitPanels(data.spec, data.result, data.categories, data.highlighted, MAX_PANELS, data.lines);
  if ('unsupported' in all) return <Placeholder reason={all.unsupported} />;

  // The space there is, on the page's own scale: what is drawn is then the same on any screen and in an export.
  const position = legendPosition(props);
  const hasLegend = (roleItems(data.spec, 'Series').length > 0 || roleItems(data.spec, 'Y').length + roleItems(data.spec, 'Y2').length > 1) && (boolProp(objs, 'legend', 'show') ?? true);
  const width = visual.width - 24 - (hasLegend && position.startsWith('Right') ? 120 : 0);
  const height = visual.height - 34 - (objectProp(visual.vcObjects, 'title', 'show') === true ? 24 : 0) - (hasLegend && position !== 'Right' ? 22 : 0);
  // Bars lying down have their names one under the other, and each needs a line (up to a point, as in a whole chart).
  const line = 1.35 * (px(numProp(objs, 'categoryAxis', 'fontSize') ?? project.report.theme.textClasses.label?.fontSize) ?? 13);
  const lowest = LYING.has(visual.type) ? Math.min(MOST, Math.max(LOWEST, 44 + data.categories.rows.length * line)) : LOWEST;
  const { columns, shown } = gridOf(all.total, width, height, numProp(objs, 'smallMultiplesLayout', 'columnCount'), lowest);
  const panels = all.panels.slice(0, shown);

  const shared: Shared = { rows: panels.flatMap((p) => p.result.rows) };
  const models: ChartModel[] = [];
  for (const p of panels) {
    const m = chartModel(props, { ...data, ...p }, shared);
    if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;
    models.push(m);
  }
  const own = boolProp(objs, 'smallMultiplesLayout', 'sharedScale') === false && hasOwnScale(visual.type);
  if (!own && hasOwnScale(visual.type)) {
    const bars = reach(visual.type, models);
    const lines = lineReach(models);
    const apart = hasLineAxis(visual);
    const { min, max } = apart ? bars : { min: Math.min(bars.min, lines.min), max: Math.max(bars.max, lines.max) };
    shared.scale = niceScale(min, max);
    shared.axisMax = Math.max(-min, max);
    if (apart && models.some((m) => m.lines)) {
      shared.lineScale = niceScale(lines.min, lines.max);
      shared.lineMax = Math.max(-lines.min, lines.max);
    }
  }
  const drawn: Drawn[] = [];
  for (const p of panels) {
    const d = draw(props, { ...data, ...p }, shared);
    if ('unsupported' in d) return <Placeholder reason={d.unsupported} />;
    drawn.push(d);
  }

  const notes: string[] = [];
  if (shown < all.total) notes.push(`Showing the first ${shown} of ${all.total}. ${shown < Math.min(all.total, MAX_PANELS) ? 'Make the chart bigger, or filter it, to see others' : 'Filter the chart to see others'}`);
  if (own) notes.push('Each small chart has its own scale: compare shapes, not heights');
  if ((takes(visual.type, 'trend') && boolProp(objs, 'trend', 'show')) || (takes(visual.type, 'forecast') && boolProp(objs, 'forecast', 'show'))) {
    notes.push('Trend lines and forecasts aren\u2019t drawn in small multiples');
  }
  const [by] = roleItems(data.spec, 'Rows');
  const fs = fieldFormat(project.model, by.field);
  const label = project.report.theme.textClasses.label ?? {};
  const text = { color: label.color, fontSize: px(label.fontSize) };
  const legend = hasLegend && models.length > 0 && (
    <ul className="odx-multiples__legend" style={text} aria-label="Legend">
      {models[0].series.map((s) => <li key={s.name}><i style={{ background: s.color }} />{s.name}</li>)}
      {models[0].lines?.map((s) => <li key={`line ${s.name}`}><i className="odx-multiples__line" style={{ background: s.color }} />{s.name}</li>)}
    </ul>
  );
  return (
    <WithNotes notes={notes}>
      <div className={`odx-multiples odx-multiples--${position.toLowerCase()}`}>
        {legend}
        <div className="odx-multiples__grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(shown / columns)}, minmax(0, 1fr))` }}>
          {panels.map((p, i) => {
            const name = valueText(p.value, fs, grouping);
            return (
              <div key={JSON.stringify(p.value)} className="odx-multiples__one" role="group" aria-label={`${by.displayName}: ${name}`}>
                <div className="odx-multiples__name" style={text} title={name}>{name}</div>
                <div className="odx-multiples__chart"><EChart option={drawn[i].option} onClick={drawn[i].onClick} /></div>
              </div>
            );
          })}
        </div>
      </div>
    </WithNotes>
  );
}
