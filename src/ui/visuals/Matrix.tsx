import { useMemo, useState, type CSSProperties } from 'react';
import { formatValue, tidyDecimal } from '../../format/format';
import type { Model } from '../../model/types';
import { matrixModel, type MatrixNode } from '../../query/matrix';
import type { Literal } from '../../report/types';
import { ChevronDown, ChevronRight } from '../icons';
import { boolProp, numProp, pt, ruleColour, strProp } from '../theme';
import { valueText } from './BarColumn';
import { cellPainter, rangesOf, rowLook, totalLook, type Ranges } from './cellPaint';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, fieldFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

/** The most column headers drawn; the note under the matrix says when there are more. */
export const MAX_COLUMNS = 100;

/** The rows opened or closed by hand, kept while the report is open: a page change or an export draws the matrix anew. */
const toggledRows = new WeakMap<Model, Map<string, ReadonlySet<string>>>();

/** Row fields down the side, a column field across, values where they meet, with subtotals and grand totals. */
export function Matrix(props: VisualProps) {
  const { project, visual, grouping } = props;
  const data = useVisualData(props);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => toggledRows.get(project.model)?.get(visual.name) ?? new Set());
  const m = useMemo(() => (data.status === 'ready' ? matrixModel(data.spec, data.result, data.levels ?? []) : undefined), [data]);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  if (!m) return null;

  const objs = visual.objects;
  const rowFields = roleItems(data.spec, 'Rows');
  const [columnField] = roleItems(data.spec, 'Columns');
  const values = roleItems(data.spec, 'Values').map((v) => ({ ...v, fs: fieldFormat(project.model, v.field) }));
  const rowFormats = rowFields.map((f) => fieldFormat(project.model, f.field));
  const columnFormat = columnField && fieldFormat(project.model, columnField.field);

  const openAtStart = boolProp(objs, 'rowHeaders', 'expandAll') ?? false;
  const isOpen = (n: MatrixNode) => n.children.length > 0 && openAtStart !== toggled.has(n.id);
  const toggle = (id: string) => {
    const next = new Set(toggled);
    if (!next.delete(id)) next.add(id);
    setToggled(next);
    const kept = toggledRows.get(project.model) ?? new Map<string, ReadonlySet<string>>();
    toggledRows.set(project.model, kept.set(visual.name, next));
  };
  const rows: MatrixNode[] = [];
  const list = (n: MatrixNode) => { for (const c of n.children) { rows.push(c); if (isOpen(c)) list(c); } };
  list(m.root);

  const rowTotals = boolProp(objs, 'subTotals', 'rowSubtotals') ?? true;
  const columnTotals = !columnField || (boolProp(objs, 'subTotals', 'columnSubtotals') ?? true);
  // Each header across: a value of the column field, then the total. Without a column field only the totals remain.
  const across: { at: number | 'total'; text: string }[] = [
    ...m.columns.slice(0, MAX_COLUMNS).map((c, i) => ({ at: i, text: valueText(c, columnFormat, grouping) })),
    ...(columnTotals ? [{ at: 'total' as const, text: columnField ? 'Total' : '' }] : []),
  ];

  const label = project.report.theme.textClasses.label ?? {};
  const font: CSSProperties = {
    fontFamily: strProp(objs, 'values', 'fontFamily') ?? label.fontFace,
    fontSize: pt(numProp(objs, 'values', 'fontSize') ?? label.fontSize),
    color: strProp(objs, 'values', 'fontColor') ?? label.color,
  };
  const rule = `1px solid ${ruleColour(project.report.theme)}`;
  const cell: CSSProperties = { padding: '3px 8px', textAlign: 'right', borderBottom: rule, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
  const paper = strProp(visual.vcObjects, 'background', 'color') ?? project.report.theme.background;
  const head: CSSProperties = {
    ...cell, fontWeight: 600, background: strProp(objs, 'columnHeaders', 'backColor') ?? paper,
    color: strProp(objs, 'columnHeaders', 'fontColor') ?? label.color,
  };
  const side: CSSProperties = { ...cell, textAlign: 'left' };
  const text = (v: Literal, fs: string | undefined) => formatValue(typeof v === 'number' && !fs ? tidyDecimal(v) : v, fs, grouping);
  // Cells are compared with those of their own row level: a region's total against other regions, not against a city.
  // Totals, and the subtotals above open rows, keep their usual look.
  const painter = cellPainter(visual, values);
  const valueAt = (n: MatrixNode, at: number | 'total') => (key: string) => n.cells.get(at)?.[values.findIndex((v) => v.key === key)] ?? null;
  const ranges: Ranges[] = [];
  if (painter) {
    const valueColumns: (number | 'total')[] = columnField ? m.columns.map((_, i) => i) : ['total'];
    for (let level = m.root.children; level.length > 0; level = level.flatMap((n) => n.children)) {
      ranges.push(rangesOf(values, level.flatMap((n) => valueColumns.map((at) => valueAt(n, at)))));
    }
  }
  const paint = (n: MatrixNode, at: number | 'total', key: string) => (
    painter && n.depth >= 0 && !isOpen(n) && (at !== 'total' || !columnField) ? painter(key, valueAt(n, at), ranges[n.depth]) : undefined
  );
  const cells = (n: MatrixNode, blank: boolean) => across.flatMap((a) => values.map((v, i) => (
    <td key={`${a.at}:${v.key}`} style={{ ...cell, ...(columnField && a.at === 'total' ? { fontWeight: 'bold' } : {}), ...paint(n, a.at, v.key) }}>
      {blank ? '' : text(n.cells.get(a.at)?.[i] ?? null, v.fs)}
    </td>
  )));
  const corner = rowFields.map((f) => f.displayName).join(' / ');
  const twoRows = Boolean(columnField) && values.length > 1;

  return (
    <div className="odx-matrix" style={{ color: font.color }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', ...font }}>
        <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
          <tr>
            <th scope="col" rowSpan={twoRows ? 2 : 1} style={{ ...head, textAlign: 'left', verticalAlign: 'bottom' }}>{corner}</th>
            {columnField
              ? across.map((a) => <th key={a.at} scope="col" colSpan={values.length} style={{ ...head, ...(twoRows ? { textAlign: 'center' } : {}) }}>{a.text}</th>)
              : values.map((v) => <th key={v.key} scope="col" style={head}>{v.displayName}</th>)}
          </tr>
          {twoRows && (
            <tr>{across.flatMap((a) => values.map((v) => <th key={`${a.at}:${v.key}`} scope="col" style={head}>{v.displayName}</th>))}</tr>
          )}
        </thead>
        <tbody>
          {rows.slice(0, MAX_RENDERED).map((n, i) => {
            const name = valueText(n.value, rowFormats[n.depth], grouping);
            const parent = n.children.length > 0;
            const open = isOpen(n);
            return (
              <tr key={n.id} style={{ ...rowLook(objs, i), ...(parent && open ? { fontWeight: 'bold' } : {}) }}>
                <th scope="row" style={{ ...side, fontWeight: 'inherit', paddingLeft: 8 + n.depth * 16 }}>
                  {parent ? (
                    <button type="button" className="odx-matrix__toggle" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`} onClick={() => toggle(n.id)}>
                      {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                    </button>
                  ) : rowFields.length > 1 && <span className="odx-matrix__space" />}
                  {name}
                </th>
                {cells(n, parent && open && !rowTotals)}
              </tr>
            );
          })}
          {(rowTotals || rowFields.length === 0) && (
            <tr style={totalLook(objs, 'rowTotal')}>
              <th scope="row" style={{ ...side, fontWeight: 'inherit' }}>{rowFields.length ? 'Total' : ''}</th>
              {cells(m.root, false)}
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > MAX_RENDERED && <div className="odx-matrix__note">{capNote(rows.length, 'rows', grouping)}</div>}
      {m.columns.length > MAX_COLUMNS && (
        <div className="odx-matrix__note">Showing first {MAX_COLUMNS} of {formatValue(m.columns.length, '#,0', grouping)} columns</div>
      )}
    </div>
  );
}
