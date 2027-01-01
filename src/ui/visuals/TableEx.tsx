import type { CSSProperties } from 'react';
import { formatValue, tidyDecimal } from '../../format/format';
import { findColumn } from '../../model/load';
import type { Literal } from '../../report/types';
import { Image } from '../icons';
import { boolProp, numProp, pt, ruleColour, strProp } from '../theme';
import { cellPainter, rangesOf, rowLook, totalLook } from './cellPaint';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, fieldFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

const isNumber = (type: string | undefined) => type === 'int64' || type === 'double' || type === 'decimal';
const isGroup = (key: string) => /^g\d+$/.test(key);

/** Fetching them would tell other sites who looks at which row. */
const WEB_PICTURE = <span title="Pictures from web addresses are not loaded, to keep your data on this device"><Image size={16} aria-hidden="true" style={{ opacity: 0.45 }} /></span>;

/** A table: header row, one row per group formatted per column, then a bold totals row. */
export function TableEx(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const { project, visual, grouping } = props;
  const objs = visual.objects;
  const cols = roleItems(data.spec, 'Values').map((c) => ({
    ...c, fs: fieldFormat(project.model, c.field),
    right: !isGroup(c.key) || (!project.dataset && isNumber(findColumn(project.model, c.field.table, c.field.name)?.dataType)),
    picture: c.field.kind === 'column' && findColumn(project.model, c.field.table, c.field.name)?.dataCategory?.toLowerCase() === 'imageurl',
  }));
  const { rows, totals } = data.result;
  // Calculated values without a format are shortened; plain columns show exactly what the data holds.
  const text = (v: Literal, { fs, field }: (typeof cols)[number]) =>
    formatValue(typeof v === 'number' && !fs && field.kind !== 'column' ? tidyDecimal(v) : v, fs, grouping);
  const label = project.report.theme.textClasses.label ?? {};

  const font: CSSProperties = {
    fontFamily: strProp(objs, 'values', 'fontFamily') ?? label.fontFace,
    fontSize: pt(numProp(objs, 'values', 'fontSize') ?? label.fontSize),
    color: strProp(objs, 'values', 'fontColor') ?? label.color,
  };
  const rule = (boolProp(objs, 'grid', 'gridHorizontal') ?? true)
    ? `1px solid ${strProp(objs, 'grid', 'gridHorizontalColor') ?? ruleColour(props.project.report.theme)}` : undefined;
  const painter = cellPainter(visual, cols);
  const ranges = painter && rangesOf(cols, rows.map((r) => (k: string) => r[k]));
  const cell = (c: (typeof cols)[number]): CSSProperties => ({
    padding: '3px 6px', textAlign: c.right ? 'right' : 'left', borderBottom: rule, whiteSpace: 'nowrap',
  });
  const head: CSSProperties = {
    color: strProp(objs, 'columnHeaders', 'fontColor') ?? label.color,
    background: strProp(objs, 'columnHeaders', 'backColor'),
    fontSize: pt(numProp(objs, 'columnHeaders', 'fontSize') ?? label.fontSize),
    fontWeight: 600,
    fontFamily: strProp(objs, 'columnHeaders', 'fontFamily'),
    position: 'sticky',
    top: 0,
  };

  return (
    <div style={{ width: '100%', height: '100%', overflow: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', ...font }}>
        <thead>
          <tr>
            {cols.map((c) => <th key={c.key} style={{ ...cell(c), ...head }}>{c.displayName}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX_RENDERED).map((r, i) => (
            <tr key={i} style={rowLook(objs, i)}>
              {cols.map((c) => <td key={c.key} style={{ ...cell(c), ...painter?.(c.key, (k) => r[k] ?? null, ranges!) }}>{c.picture && r[c.key] ? WEB_PICTURE : text(r[c.key] ?? null, c)}</td>)}
            </tr>
          ))}
          {totals && (
            <tr style={totalLook(objs, 'total')}>
              {cols.map((c, i) => (
                <td key={c.key} style={cell(c)}>
                  {isGroup(c.key) ? (i === 0 ? 'Total' : '') : text(totals[c.key] ?? null, c)}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > MAX_RENDERED && (
        <div style={{ padding: '3px 6px', fontStyle: 'italic', opacity: 0.7 }}>{capNote(rows.length, 'rows', grouping)}</div>
      )}
    </div>
  );
}
