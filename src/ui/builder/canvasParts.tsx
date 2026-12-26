import { pictureOf } from '../../builder/elements';
import { labelOfType } from '../../builder/roles';
import { useEffect } from 'react';
import { CircleAlert, CircleCheck, LayoutDashboard, MousePointerClick, X } from '../icons';
import { isBuilderType, ROLE_SPEC, textboxText, type BuilderVisualType } from '../../builder/report';
import { TEMPLATES, type TemplateId } from '../../builder/templates';
import type { Visual } from '../../report/types';
import { IconButton } from '../kit';
import { VISUAL_ICONS } from './icons';

/** The wells a visual needs before it can show anything (the query refuses a chart without both). */
const REQUIRED: Partial<Record<BuilderVisualType, string[]>> = {
  clusteredBarChart: ['Category', 'Y'],
  clusteredColumnChart: ['Category', 'Y'],
  barChart: ['Category', 'Y'],
  columnChart: ['Category', 'Y'],
  hundredPercentStackedBarChart: ['Category', 'Y'],
  hundredPercentStackedColumnChart: ['Category', 'Y'],
  lineClusteredColumnComboChart: ['Category', 'Y', 'Y2'],
  lineStackedColumnComboChart: ['Category', 'Y', 'Y2'],
  lineChart: ['Category', 'Y'],
  areaChart: ['Category', 'Y'],
  pieChart: ['Category', 'Y'],
  donutChart: ['Category', 'Y'],
  scatterChart: ['X', 'Y'],
  card: ['Values'],
  kpi: ['Indicator'],
  tableEx: ['Values'],
  pivotTable: ['Rows', 'Values'],
  slicer: ['Values'],
  advancedSlicerVisual: ['Values'],
  listSlicer: ['Values'],
  textSlicer: ['Values'],
  stackedAreaChart: ['Category', 'Y'],
  hundredPercentStackedAreaChart: ['Category', 'Y'],
  ribbonChart: ['Category', 'Y'],
  waterfallChart: ['Category', 'Y'],
  funnel: ['Category', 'Y'],
  aiNarratives: ['Category', 'Y'],
  treemap: ['Group', 'Values'],
  gauge: ['Y'],
  cardVisual: ['Data'],
  multiRowCard: ['Values'],
  keyDriversVisual: ['Target', 'ExplainBy'],
  decompositionTreeVisual: ['Analyze', 'ExplainBy'],
};
const joinLabels = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The labels of the wells a built visual still needs, when it can't show anything yet; undefined when it can. */
export function missingWells(v: Visual): string[] | undefined {
  if (!isBuilderType(v.type)) return undefined;
  const empty = (role: string) => (v.roles[role]?.length ?? 0) === 0;
  if (!(REQUIRED[v.type] ?? []).some(empty)) return undefined;
  const label = (role: string) => ROLE_SPEC[v.type as BuilderVisualType].find((s) => s.role === role)?.label ?? role;
  return (REQUIRED[v.type] ?? []).filter(empty).map(label);
}

/**
 * What an unfinished built visual shows: its type's picture, faint, and what to add. A text box without text shows
 * a hint only while editing.
 */
export function VisualGhost({ visual, editing }: { visual: Visual; editing: boolean }) {
  if (!isBuilderType(visual.type)) return null;
  const Icon = VISUAL_ICONS[visual.type];
  const label = labelOfType(visual.type);
  const missing = missingWells(visual);
  const text = visual.type === 'textbox' ? 'Write its text under Format'
    : visual.type === 'image' ? 'Choose a picture under Format'
    : missing && missing.length > 0 ? `Add fields to ${joinLabels(missing)}` : 'Add data fields';
  return (
    <div className="odx-ghost" data-ghost="">
      <Icon className="odx-ghost__icon" aria-hidden="true" strokeWidth={1.25} />
      <div className="odx-ghost__title">{label}</div>
      {editing && <div className="odx-ghost__text">{text}</div>}
    </div>
  );
}

/** Whether the visual shows its ghost instead of itself. */
export function showsGhost(v: Visual, editing: boolean): boolean {
  if (v.type === 'textbox') return editing && textboxText(v).trim() === '';
  if (v.type === 'image') return editing && pictureOf(v) === undefined;
  return missingWells(v) !== undefined;
}

/** The guidance over an empty page: how to start, and quick-start buttons. */
export function EmptyCanvas({ onAdd, onSuggest, onAddData, onTemplate }: {
  onAdd: (type: BuilderVisualType) => void; onSuggest: () => void; /** Given when the report has no tables yet. */ onAddData?: () => void;
  onTemplate: (id: TemplateId) => void;
}) {
  const templates = (
    <div className="odx-templates">
      <p className="odx-templates__label">Or start from a department dashboard</p>
      <div className="odx-templates__list">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" className="odx-templates__item" title={t.summary} onClick={() => onTemplate(t.id)}>{t.name}</button>
        ))}
      </div>
    </div>
  );
  const quick: { type: BuilderVisualType; label: string; hint: string }[] = [
    { type: 'card', label: 'Card', hint: 'One big number' },
    { type: 'clusteredColumnChart', label: 'Column chart', hint: 'Compare categories' },
    { type: 'tableEx', label: 'Table', hint: 'Rows and columns' },
  ];
  if (onAddData) {
    return (
      <section className="odx-getstarted" role="region" aria-label="Get started">
        <div className="odx-getstarted__card">
          <span className="odx-getstarted__badge"><LayoutDashboard size={22} aria-hidden="true" /></span>
          <h2 className="odx-getstarted__title">Add data to your report</h2>
          <p className="odx-getstarted__text">Choose CSV files or an Excel workbook. Then build visuals from their columns.</p>
          <button type="button" className="odx-getstarted__suggest" onClick={onAddData}>Add data from Excel or CSV</button>
          {templates}
        </div>
      </section>
    );
  }
  return (
    <section className="odx-getstarted" role="region" aria-label="Get started">
      <div className="odx-getstarted__card">
        <span className="odx-getstarted__badge"><LayoutDashboard size={22} aria-hidden="true" /></span>
        <h2 className="odx-getstarted__title">Build your first visual</h2>
        <p className="odx-getstarted__text">
          Start with a suggested page you can change, or pick a visual below, check fields in the Data pane, or drag a
          field onto the page.
        </p>
        <button type="button" className="odx-getstarted__suggest" onClick={onSuggest}>Suggest charts from my data</button>
        <div className="odx-getstarted__quick">
          {quick.map(({ type, label, hint }) => {
            const Icon = VISUAL_ICONS[type];
            return (
              <button key={type} type="button" className="odx-quick" onClick={() => onAdd(type)} aria-label={label} title={`Add a ${label.toLowerCase()}`}>
                <Icon size={22} aria-hidden="true" className="odx-quick__icon" />
                <span className="odx-quick__label">{label}</span>
                <span className="odx-quick__hint" aria-hidden="true">{hint}</span>
              </button>
            );
          })}
        </div>
        {templates}
        <p className="odx-getstarted__tip"><MousePointerClick size={14} aria-hidden="true" /> Drag to move, pull the handles to resize, Delete removes, Ctrl+Z undoes.</p>
      </div>
    </section>
  );
}

/** A short message over the bottom of the canvas: an error (until dismissed) or a confirmation (a few seconds). */
export function Toast({ tone, message, onDismiss }: { tone: 'error' | 'success'; message: string; onDismiss: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDismiss, tone === 'error' ? 9000 : 4000);
    return () => clearTimeout(t);
  }, [tone, message, onDismiss]);
  const Icon = tone === 'error' ? CircleAlert : CircleCheck;
  return (
    <div className={`odx-toast odx-toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden="true" className="odx-toast__icon" />
      <span className="odx-toast__text">{message}</span>
      <IconButton label="Dismiss" icon={<X size={14} aria-hidden="true" />} onClick={onDismiss} />
    </div>
  );
}
