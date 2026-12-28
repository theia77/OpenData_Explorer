/** The Format tab of the Visualizations pane: how the selected visual looks. */
import { RotateCcw } from '../icons';
import { useEffect, useState, type ReactNode } from 'react';
import {
  autoTitle, colorOf, dataLabelsOn, FORMAT_SPEC, isBuilderType, moveResize, projectionName, setColor,
  setDataLabels, setSort, setTextboxText, setTitle, textboxText, titleState, splits,
} from '../../builder/report';
import { formatOf, FORECAST_POINTS, frameColours, setForecast, setFormat, setSeriesColor, setTrend, takes, type Card, type SeriesKey } from '../../builder/format';
import { findColumn } from '../../model/load';
import { isSlicer } from '../../builder/roles';
import { slicerStyle, type SlicerStyle } from '../../query/slicer';
import type { Literal, Report, Visual } from '../../report/types';
import { IconButton } from '../kit';
import { isElement } from '../../builder/roles';
import { ElementFormat } from './ElementFormat';
import { ConditionalFormat } from './ConditionalFormat';
import { isSplit } from '../../query/smallMultiples';
import { chartModel } from '../visuals/BarColumn';
import { firstPanel, hasOwnScale } from '../visuals/Chart';
import { pieModel } from '../visuals/Pie';
import type { VisualProps } from '../visuals/registry';
import { useVisualData } from '../visuals/useVisualData';

export type Edit = (op: (r: Report) => Report, opts?: { merge?: string }) => boolean;

const MAX_SERIES = 20;
const SLICER_MODES: Record<SlicerStyle, string> = { list: 'Basic', dropdown: 'Dropdown', range: 'Between', relative: 'Relative', buttons: 'Basic', text: 'Basic' };

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="odx-fmt">
      <h3 className="odx-fmt__title">{title}</h3>
      <div className="odx-fmt__body">{children}</div>
    </section>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="odx-fmt__check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Any colour; `value` is what is drawn now, and `onReset` (when something was chosen) goes back. */
export function Colour({ label, value, onChange, onReset }: { label: string; value: string; onChange: (c: string) => void; onReset?: () => void }) {
  return (
    <div className="odx-fmt__colour">
      <label>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '#000000'} onChange={(e) => onChange(e.target.value)} />
        <span>{label}</span>
      </label>
      {onReset && <IconButton label={`Reset ${label.toLowerCase()}`} icon={<RotateCcw size={14} aria-hidden="true" />} onClick={onReset} />}
    </div>
  );
}

export function NumberField({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <label className="odx-fmt__num">
      <span>{label}</span>
      <input
        className="odx-input" inputMode="numeric" value={text} aria-label={label}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
      />
    </label>
  );
}

/** A colour swatch for each series of a chart, or each slice of a pie; the names come from the data. */
function SeriesColours({ view, edit }: { view: VisualProps; edit: Edit }) {
  const pie = view.visual.type === 'pieChart' || view.visual.type === 'donutChart';
  const data = useVisualData(view, { chart: pie ? 'filter' : 'split' });
  if (data.status !== 'ready') return null;
  let series: { name: string; color: string; key?: SeriesKey }[];
  if (pie) {
    const m = pieModel(view, data);
    if ('unsupported' in m) return null;
    series = m.slices;
  } else {
    const m = chartModel(view, firstPanel(data));
    if ('unsupported' in m) return null;
    series = [...m.series, ...(m.lines ?? [])];
    if (series.length < 2 && !m.legend) return null;
  }
  const v = view.visual.name;
  return (
    <Section title={pie ? 'Slice colours' : 'Series colours'}>
      {series.slice(0, MAX_SERIES).map((s) => (
        <Colour
          key={s.name} label={`Colour of ${s.name}`} value={s.color}
          onChange={(c) => edit((r) => setSeriesColor(r, v, s.key!, c), { merge: `series:${v}:${s.name}` })}
        />
      ))}
      {series.length > MAX_SERIES && <p className="odx-pane-hint">The first {MAX_SERIES} are listed; the rest take the theme's colours.</p>}
    </Section>
  );
}

interface Props { visual: Visual; view: VisualProps; edit: Edit }

export function FormatTab({ visual, view, edit }: Props) {
  if (!isBuilderType(visual.type)) return null;
  const spec = FORMAT_SPEC[visual.type];
  const theme = view.project.report.theme;
  const frame = frameColours(theme);
  const t = titleState(visual);
  const color = colorOf(visual);
  const sortable = Object.entries(visual.roles)
    .filter(([role]) => !splits(visual.type, role))
    .flatMap(([, ps]) => ps);
  const sort = visual.sort[0];
  const sortIndex = sort ? sortable.findIndex((p) => JSON.stringify(p.field) === JSON.stringify(sort.field)) : -1;
  const v = visual.name;

  const get = (card: Card, prop: string) => formatOf(visual, card, prop);
  const set = (card: Card, prop: string, value: Literal, merge = true) => edit((r) => setFormat(r, v, card, prop, value), merge ? { merge: `${card}.${prop}:${v}` } : undefined);
  const colourOf = (label: string, card: Card, prop: string, fallback: string) => (
    <Colour
      label={label} value={String(get(card, prop) ?? fallback)} onChange={(c) => set(card, prop, c)}
      onReset={get(card, prop) === undefined || card === 'background' || card === 'border' || card === 'title' ? undefined : () => set(card, prop, null)}
    />
  );
  const numberOf = (label: string, card: Card, prop: string, fallback: number) => (
    <NumberField label={label} value={Number(get(card, prop) ?? fallback)} onCommit={(n) => set(card, prop, n)} />
  );
  const labelSize = theme.textClasses.label?.fontSize ?? 10;
  const labelColour = theme.textClasses.label?.color ?? theme.foreground;
  const isCard = visual.type === 'card';
  const isPie = visual.type === 'pieChart' || visual.type === 'donutChart';
  const hasLegend = takes(visual.type, 'legend') && (isPie || Boolean(visual.roles.Series?.length) || (visual.roles.Y?.length ?? 0) + (visual.roles.Y2?.length ?? 0) > 1);
  const manySeries = isPie || hasLegend;
  const canForecast = takes(visual.type, 'forecast') && !visual.roles.Series?.length && (visual.roles.Y?.length ?? 0) < 2;
  const forecasting = get('forecast', 'show') === true && get('forecast', 'points') !== undefined;
  const slicerField = visual.type === 'slicer' ? visual.roles.Values?.[0]?.field : undefined;
  const fieldType = slicerField && findColumn(view.project.model, slicerField.table, slicerField.name)?.dataType;
  const style = slicerStyle(visual, fieldType);

  const place = (
    <Section title="Size and position">
      <div className="odx-fmt__grid">
        <NumberField label="X" value={visual.x} onCommit={(n) => edit((r) => moveResize(r, v, { x: n }))} />
        <NumberField label="Y" value={visual.y} onCommit={(n) => edit((r) => moveResize(r, v, { y: n }))} />
        <NumberField label="Width" value={visual.width} onCommit={(n) => edit((r) => moveResize(r, v, { width: n }))} />
        <NumberField label="Height" value={visual.height} onCommit={(n) => edit((r) => moveResize(r, v, { height: n }))} />
      </div>
    </Section>
  );
  if (isElement(visual.type)) {
    return <div className="odx-fmtlist"><ElementFormat visual={visual} report={view.project.report} edit={edit} />{place}</div>;
  }
  return (
    <div className="odx-fmtlist">
      {visual.type === 'textbox' && (
        <Section title="Text">
          <label className="odx-fmt__field">
            <span className="odx-sr-only">Text</span>
            <textarea
              className="odx-input odx-fmt__textarea" aria-label="Text" rows={4} value={textboxText(visual)}
              placeholder="Type the text to show"
              onChange={(e) => edit((r) => setTextboxText(r, v, e.target.value), { merge: `text:${v}` })}
            />
          </label>
        </Section>
      )}
      {spec.title && (
        <Section title="Title">
          <Check label="Show title" checked={t.show} onChange={(on) => edit((r) => setTitle(r, v, { show: on }))} />
          <div className="odx-fmt__row">
            <input
              className="odx-input odx-fmt__grow" aria-label="Title text" value={t.text} placeholder={autoTitle(visual) || 'Title'}
              onChange={(e) => edit((r) => setTitle(r, v, { text: e.target.value, ...(t.show ? {} : { show: true }) }), { merge: `title:${v}` })}
            />
            <IconButton
              label="Use the automatic title" icon={<RotateCcw size={14} aria-hidden="true" />} disabled={t.auto}
              onClick={() => edit((r) => setTitle(r, v, { text: null }))}
            />
          </div>
          {colourOf('Title colour', 'title', 'fontColor', frame.title)}
          <div className="odx-fmt__grid">{numberOf('Title size', 'title', 'fontSize', 11)}</div>
          <Check label="Bold title" checked={get('title', 'bold') === true} onChange={(on) => set('title', 'bold', on, false)} />
        </Section>
      )}
      {spec.color && !visual.roles.Series && (visual.roles.Y?.length ?? 1) < 2 && !visual.roles.Y2 && (
        <Section title="Colour">
          <div className="odx-swatches" role="group" aria-label="Colour">
            {theme.dataColors.map((c, i) => {
              const chosen = color ? color.toLowerCase() === c.toLowerCase() : i === 0;
              return (
                <button
                  key={`${i}${c}`} type="button" className="odx-swatch" aria-pressed={chosen} aria-label={`Colour ${c}${i === 0 ? ' (default)' : ''}`}
                  title={c} style={{ background: c }} onClick={() => edit((r) => setColor(r, v, i === 0 ? null : c))}
                />
              );
            })}
          </div>
          <Colour label="Custom colour" value={color ?? theme.dataColors[0] ?? '#117865'} onChange={(c) => edit((r) => setColor(r, v, c), { merge: `colour:${v}` })} />
        </Section>
      )}
      {manySeries && <SeriesColours view={view} edit={edit} />}
      <ConditionalFormat key={visual.name} visual={visual} model={view.project.model} theme={theme} edit={edit} />
      {(spec.dataLabels || isCard) && (
        <Section title={isCard ? 'Value' : 'Data labels'}>
          {spec.dataLabels && <Check label="Show data labels" checked={dataLabelsOn(visual)} onChange={(on) => edit((r) => setDataLabels(r, v, on))} />}
          {colourOf(isCard ? 'Value colour' : 'Label colour', 'labels', 'color', isCard ? theme.textClasses.callout?.color ?? theme.foreground : labelColour)}
          <div className="odx-fmt__grid">{numberOf(isCard ? 'Value size' : 'Label size', 'labels', 'fontSize', isCard ? theme.textClasses.callout?.fontSize ?? 28 : labelSize)}</div>
        </Section>
      )}
      {hasLegend && (
        <Section title="Legend">
          <Check label="Show legend" checked={get('legend', 'show') !== false} onChange={(on) => set('legend', 'show', on, false)} />
          <label className="odx-fmt__row">
            <span>Position</span>
            <select className="odx-input odx-fmt__grow" aria-label="Legend position" value={String(get('legend', 'position') ?? 'Top')} onChange={(e) => set('legend', 'position', e.target.value, false)}>
              <option value="Top">Top</option>
              <option value="Bottom">Bottom</option>
              <option value="Right">Right</option>
            </select>
          </label>
        </Section>
      )}
      {takes(visual.type, 'valueAxis') && (
        <Section title="Axes">
          <Check label="Show value axis" checked={get('valueAxis', 'show') !== false} onChange={(on) => set('valueAxis', 'show', on, false)} />
          <Check label="Show gridlines" checked={get('valueAxis', 'gridlineShow') !== false} onChange={(on) => set('valueAxis', 'gridlineShow', on, false)} />
          {visual.roles.Y2 && <Check label="Separate axis for the line" checked={get('valueAxis', 'secShow') !== false} onChange={(on) => set('valueAxis', 'secShow', on, false)} />}
          <div className="odx-fmt__grid">
            {numberOf('Value text size', 'valueAxis', 'fontSize', labelSize)}
            {numberOf('Category text size', 'categoryAxis', 'fontSize', labelSize)}
          </div>
        </Section>
      )}
      {isSplit(visual) && (
        <Section title="Small multiples">
          <label className="odx-fmt__row">
            <span>Columns</span>
            <select
              className="odx-input odx-fmt__grow" aria-label="Columns of small charts" value={String(get('smallMultiplesLayout', 'columnCount') ?? '')}
              onChange={(e) => set('smallMultiplesLayout', 'columnCount', e.target.value === '' ? null : Number(e.target.value), false)}
            >
              <option value="">Automatic</option>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          {hasOwnScale(visual.type) && (
            <Check label="Same scale on every small chart" checked={get('smallMultiplesLayout', 'sharedScale') !== false} onChange={(on) => set('smallMultiplesLayout', 'sharedScale', on ? null : false, false)} />
          )}
          <p className="odx-pane-hint">A chart too narrow for that many columns uses fewer.</p>
        </Section>
      )}
      {takes(visual.type, 'trend') && !isSplit(visual) && (
        <Section title={canForecast ? 'Trend and forecast' : 'Trend'}>
          <Check label="Show trend line" checked={get('trend', 'show') === true} onChange={(on) => edit((r) => setTrend(r, v, on))} />
          {get('trend', 'show') === true && colourOf('Trend line colour', 'trend', 'lineColor', color ?? theme.dataColors[0] ?? '#117865')}
          {canForecast && <Check label="Show forecast" checked={forecasting} onChange={(on) => edit((r) => setForecast(r, v, on))} />}
          {canForecast && forecasting && (
            <>
              <div className="odx-fmt__grid">
                {numberOf('Points ahead', 'forecast', 'points', FORECAST_POINTS)}
                {numberOf('Leave out last', 'forecast', 'ignoreLast', 0)}
                {numberOf('Pattern length', 'forecast', 'seasonality', 0)}
              </div>
              <label className="odx-fmt__row">
                <span>Range</span>
                <select className="odx-input odx-fmt__grow" aria-label="Forecast range" value={String(get('forecast', 'confidence') ?? '95')} onChange={(e) => set('forecast', 'confidence', e.target.value, false)}>
                  <option value="80">80 in 100</option>
                  <option value="90">90 in 100</option>
                  <option value="95">95 in 100</option>
                </select>
              </label>
              <p className="odx-pane-hint">Leave out the last point if its month or day isn't over yet. Pattern length is how many points until things repeat, such as 12 for months; 0 finds it.</p>
            </>
          )}
        </Section>
      )}
      {visual.type === 'pivotTable' && (
        <Section title="Rows and totals">
          {(visual.roles.Rows?.length ?? 0) > 1 && (
            <Check label="Open all rows" checked={get('rowHeaders', 'expandAll') === true} onChange={(on) => set('rowHeaders', 'expandAll', on, false)} />
          )}
          <Check label="Show row totals" checked={get('subTotals', 'rowSubtotals') !== false} onChange={(on) => set('subTotals', 'rowSubtotals', on, false)} />
          {visual.roles.Columns && (
            <Check label="Show column totals" checked={get('subTotals', 'columnSubtotals') !== false} onChange={(on) => set('subTotals', 'columnSubtotals', on, false)} />
          )}
        </Section>
      )}
      {visual.type === 'slicer' && (
        <Section title="Slicer">
          <label className="odx-fmt__row">
            <span>Style</span>
            <select className="odx-input odx-fmt__grow" aria-label="Slicer style" value={SLICER_MODES[style]} onChange={(e) => set('data', 'mode', e.target.value, false)}>
              <option value="Basic">List</option>
              <option value="Dropdown">Dropdown</option>
              {fieldType && fieldType !== 'string' && fieldType !== 'boolean' && <option value="Between">Range</option>}
              {fieldType === 'dateTime' && <option value="Relative">Relative dates</option>}
            </select>
          </label>
          <Check label="Show heading" checked={get('header', 'show') !== false} onChange={(on) => set('header', 'show', on, false)} />
          {(style === 'list' || style === 'dropdown') && (
            <Check label="Search box for long lists" checked={get('general', 'selfFilterEnabled') === true} onChange={(on) => set('general', 'selfFilterEnabled', on, false)} />
          )}
        </Section>
      )}
      {isSlicer(visual.type) && visual.type !== 'slicer' && (
        <Section title="Slicer"><Check label="Show heading" checked={get('header', 'show') !== false} onChange={(on) => set('header', 'show', on, false)} /></Section>
      )}
      {visual.type === 'kpi' && (
        <Section title="Target">
          <label className="odx-fmt__row">
            <span>Good is</span>
            <select className="odx-input odx-fmt__grow" aria-label="Good is" value={String(get('status', 'direction') ?? 'Positive')} onChange={(e) => set('status', 'direction', e.target.value, false)}>
              <option value="Positive">High</option>
              <option value="Negative">Low</option>
            </select>
          </label>
          <div className="odx-fmt__grid">{numberOf('Value size', 'indicator', 'fontSize', theme.textClasses.callout?.fontSize ?? 28)}</div>
        </Section>
      )}
      {spec.sort && (
        <Section title="Sort">
          <div className="odx-fmt__row">
            <select
              className="odx-input odx-fmt__grow" aria-label="Sort by" value={sortIndex}
              onChange={(e) => {
                const i = Number(e.target.value);
                edit((r) => setSort(r, v, i < 0 ? null : { field: sortable[i].field, dir: sort?.dir ?? 'desc' }));
              }}
            >
              <option value={-1}>Default order</option>
              {sortable.map((p, i) => <option key={i} value={i}>{projectionName(p)}</option>)}
            </select>
            <select
              className="odx-input" aria-label="Sort direction" value={sort?.dir ?? 'desc'} disabled={!sort}
              onChange={(e) => sort && edit((r) => setSort(r, v, { field: sort.field, dir: e.target.value as 'asc' | 'desc' }))}
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
        </Section>
      )}
      <Section title="Background">
        <Check label="Show background" checked={get('background', 'show') !== false} onChange={(on) => set('background', 'show', on, false)} />
        {colourOf('Background colour', 'background', 'color', frame.card)}
        <div className="odx-fmt__grid">{numberOf('Transparency %', 'background', 'transparency', 0)}</div>
      </Section>
      <Section title="Border">
        <Check label="Show border" checked={get('border', 'show') === true} onChange={(on) => set('border', 'show', on, false)} />
        {colourOf('Border colour', 'border', 'color', frame.border)}
        <div className="odx-fmt__grid">
          {numberOf('Border width', 'border', 'width', 1)}
          {numberOf('Corner radius', 'border', 'radius', 0)}
        </div>
      </Section>
      {place}
    </div>
  );
}
