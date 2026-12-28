import { useEffect, useMemo, useState } from 'react';
import { messageOf, type LoadedProject } from '../../app/loadProject';
import type { ColFilter } from '../../dax/context';
import { explainMeasure, stepValues, type ExplainStep, type StepValue } from '../../dax/explain';
import { formatValue, GROUPED, tidyDecimal, type Grouping } from '../../format/format';
import type { Measure } from '../../model/types';
import { buildVisualQuery, conditionToSql, type InteractionState } from '../../query/visualQuery';
import type { Literal, Page, Visual } from '../../report/types';
import { Banner, Button, Dialog, Spinner } from '../kit';
import { fieldFormat, useEvaluator } from '../visuals/useVisualData';

/** The most items offered of a column. */
const MAX_ITEMS = 200;

interface Props {
  project: LoadedProject;
  measure: Measure;
  /** The page being looked at, whose filters and slicers can apply, and the visual the question is about. */
  page?: Page;
  visual?: Visual;
  state: InteractionState;
  grouping: Grouping;
  onEdit: () => void;
  onClose: () => void;
}

/** The filters a measure is under on the page: the report's, the page's, the slicers' and the visual's own. */
function pageFilters({ project, measure, page, visual, state }: Props): { filters: ColFilter[] } | { reason: string } {
  if (!page) return { filters: [] };
  const card: Visual = {
    name: visual?.name ?? 'explain:', type: 'card', x: 0, y: 0, z: 0, width: 0, height: 0, sort: [], objects: {}, vcObjects: {}, raw: null,
    roles: { Values: [{ queryRef: measure.name, field: { kind: 'measure', table: measure.table, name: measure.name } }] },
    filters: visual?.filters ?? [],
  };
  const spec = buildVisualQuery(project.report, page, card, project.model, state);
  if (spec === null) return { filters: [] };
  return 'unsupported' in spec ? { reason: spec.reason } : { filters: spec.query.filters };
}

const columnKey = (table: string, name: string) => JSON.stringify([table, name]);

/** A measure in plain words, and every part of its number with the part's own value. */
export function ExplainDialog(props: Props) {
  const { project, measure, page, grouping, onEdit, onClose } = props;
  const { model } = project;
  const evaluator = useEvaluator(project);
  const explained = useMemo(() => explainMeasure(model, measure.name), [model, measure.name]);
  // As it was when asked: the page behind can't change while the dialog is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const onPage = useMemo(() => pageFilters(props), []);
  const filtered = 'filters' in onPage && onPage.filters.length > 0;
  const [usePage, setUsePage] = useState(filtered);
  const [column, setColumn] = useState('');
  const [found, setFound] = useState<{ of: string; items: Literal[] }>();
  const [item, setItem] = useState(0);
  const [values, setValues] = useState<Map<ExplainStep, StepValue>>();
  const [error, setError] = useState<string>();

  const picked = useMemo(() => {
    if (!column) return undefined;
    const [table, name] = JSON.parse(column) as [string, string];
    return model.tables.find((t) => t.name === table)?.columns.find((c) => c.name === name);
  }, [column, model]);
  /** The items belong to a column under certain filters: those of an earlier choice are never used. */
  const chosen = `${usePage} ${column}`;
  const items = found?.of === chosen ? found.items : undefined;
  const base = useMemo(() => (usePage && 'filters' in onPage ? onPage.filters : []), [usePage, onPage]);
  const textOf = (v: Literal, format?: string) => (v === null || v === '' ? 'Blank' : formatValue(typeof v === 'number' && !format ? tidyDecimal(v) : v, format, grouping));

  // The items of the chosen column.
  useEffect(() => {
    let live = true;
    if (!picked) return undefined;
    evaluator.evaluate({ groupBy: [{ table: picked.table, column: picked.name }], measures: [], filters: base, measureFilters: [], orderBy: [{ key: 'g0', dir: 'asc', nulls: 'first' }], limit: MAX_ITEMS }).then(
      (r) => {
        if (!live) return;
        if ('unsupported' in r) setError(r.reason); else setFound({ of: chosen, items: r.rows.map((x) => x.g0 as Literal) });
      },
      (e) => { if (live) setError(messageOf(e)); },
    );
    return () => { live = false; };
  }, [picked, base, evaluator, chosen]);

  // The value of each part, for what is chosen.
  useEffect(() => {
    let live = true;
    setValues(undefined);
    setError(undefined);
    if (!explained || (picked && !items?.length)) return undefined;
    (async () => {
      const own: ColFilter[] = picked && items
        ? [{ col: { table: picked.table, column: picked.name }, sql: conditionToSql({ op: 'in', values: [items[item] ?? null] }, picked.dataType) }] : [];
      const worked = await stepValues(evaluator, explained.step, [...base, ...own]);
      if (live) setValues(worked);
    })().catch((e) => { if (live) setError(messageOf(e)); });
    return () => { live = false; };
  }, [explained, evaluator, base, picked, items, item]);

  const total = model.groupTotals ? GROUPED : undefined;
  const valueOf = (s: ExplainStep) => {
    if (!s.ask) return null;
    const v = values?.get(s);
    if (!v) return <span className="odx-explain__value" aria-hidden="true">{'\u2026'}</span>;
    if ('reason' in v) return <span className="odx-explain__value odx-explain__value--none" title={v.reason}>No value</span>;
    const format = s === explained?.step ? fieldFormat(model, { kind: 'measure', table: measure.table, name: measure.name }) : s.format ?? total;
    return <span className="odx-explain__value">{textOf(v.value, format)}</span>;
  };
  const row = (s: ExplainStep, key: number) => {
    const v = values?.get(s);
    return (
      <li key={key}>
        <div className="odx-explain__row">
          <span className="odx-explain__what">
            <span>{s === explained?.step ? measure.name : s.title}</span>
            <code>{s.dax}</code>
            {s.note && <small>{s.note}</small>}
            {v && 'reason' in v && <small>{v.reason}</small>}
          </span>
          {valueOf(s)}
        </div>
        {s.children.length > 0 && <ul>{s.children.map(row)}</ul>}
      </li>
    );
  };

  return (
    <Dialog
      open title={`How ${measure.name} is worked out`} onClose={onClose}
      actions={<><Button onClick={onEdit}>Edit measure</Button><Button variant="primary" onClick={onClose}>Done</Button></>}
    >
      <div className="odx-form odx-explain">
        {!explained ? <Banner tone="error">This formula can't be read.</Banner> : (
          <>
            <p className="odx-explain__words">{explained.words}</p>
            <div className="odx-explain__pick">
              <label className="odx-form__field">
                Show the numbers for
                <select className="odx-input" value={column} onChange={(e) => { setColumn(e.target.value); setItem(0); }}>
                  <option value="">Everything</option>
                  {model.tables.map((t) => (
                    <optgroup key={t.name} label={t.name}>
                      {t.columns.filter((c) => !c.isHidden).map((c) => <option key={c.name} value={columnKey(t.name, c.name)}>One {c.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
              {picked && (
                <label className="odx-form__field">
                  {picked.name}
                  <select className="odx-input" value={item} disabled={!items?.length} onChange={(e) => setItem(Number(e.target.value))}>
                    {items?.map((v, i) => <option key={i} value={i}>{textOf(v, picked.formatString)}</option>)}
                  </select>
                </label>
              )}
            </div>
            {items?.length === MAX_ITEMS && <p className="odx-measure__help">The first {MAX_ITEMS} are listed.</p>}
            {picked && items?.length === 0 && <p className="odx-measure__help">There is no {picked.name} under these filters.</p>}
            {filtered && page && (
              <label className="odx-explain__check">
                <input type="checkbox" checked={usePage} onChange={(e) => { setUsePage(e.target.checked); setItem(0); }} />
                With the filters and slicers of {page.displayName}
              </label>
            )}
            {'reason' in onPage && <Banner tone="info">The filters of this page can't be used here, so these are the numbers without them: {onPage.reason}</Banner>}
            {error && <Banner tone="error">{error}</Banner>}
            {!values && !error && !(picked && items?.length === 0) && <Spinner size={16} label="Working out the parts" />}
            <ul className="odx-explain__steps" aria-label="Parts of the number">{row(explained.step, 0)}</ul>
            {explained.cut && <p className="odx-measure__help">This formula has more parts than are listed here.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
