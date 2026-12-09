import { useState, type MouseEvent } from 'react';
import { formatValue } from '../../format/format';
import type { Literal } from '../../report/types';
import { boolProp, numProp, pt, strProp } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { sameLiteral } from '../interaction';
import { capNote, fieldFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

/** A list or dropdown of the field's distinct values (ascending) with "All"; Ctrl-click selects several. */
export function Slicer(props: VisualProps) {
  const [open, setOpen] = useState(false);
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const { project, visual, state, dispatch, grouping } = props;
  const objs = visual.objects;
  const [item] = roleItems(data.spec, 'Values');
  if (!item) return <Placeholder reason="slicer without a field" />;
  const values: Literal[] = data.result.rows.map((r) => r[item.key] ?? null);
  const fs = fieldFormat(project.model, item.field);
  const label = (v: Literal) => (v === null ? '(Blank)' : formatValue(v, fs, grouping));
  const selected = state.slicers.get(visual.name) ?? [];
  const isSelected = (v: Literal) => selected.some((s) => sameLiteral(s, v));

  const choose = (v: Literal | 'all', e: MouseEvent) => {
    let next: Literal[];
    if (v === 'all') next = [];
    else if (e.ctrlKey || e.metaKey) next = isSelected(v) ? selected.filter((s) => !sameLiteral(s, v)) : [...selected, v];
    else next = selected.length === 1 && isSelected(v) ? [] : [v];
    dispatch({ type: 'slicer', visual: visual.name, values: next });
  };

  const theme = project.report.theme.textClasses.label ?? {};
  const itemStyle = {
    color: strProp(objs, 'items', 'fontColor') ?? theme.color,
    fontSize: pt(numProp(objs, 'items', 'textSize') ?? theme.fontSize),
    fontFamily: strProp(objs, 'items', 'fontFamily') ?? theme.fontFace,
  };
  const list = (
    <ul role="listbox" aria-multiselectable="true" style={{ listStyle: 'none', margin: 0, padding: 0, overflowY: 'auto', ...itemStyle }}>
      {[{ key: 'all', v: 'all' as const, text: 'All', on: selected.length === 0 },
        ...values.slice(0, MAX_RENDERED).map((v, i) => ({ key: String(i), v, text: label(v), on: isSelected(v) }))].map((o) => (
        <li
          key={o.key}
          role="option"
          aria-selected={o.on}
          onClick={(e) => choose(o.v, e)}
          style={{ cursor: 'pointer', padding: '1px 4px', whiteSpace: 'nowrap', background: o.on ? '#E6F0FB' : undefined }}
        >
          <input type="checkbox" checked={o.on} readOnly tabIndex={-1} style={{ margin: '0 4px 0 0', verticalAlign: 'middle' }} />
          {o.text}
        </li>
      ))}
      {values.length > MAX_RENDERED && (
        <li style={{ padding: '1px 4px', fontStyle: 'italic', opacity: 0.7 }}>{capNote(values.length, 'items', grouping)}</li>
      )}
    </ul>
  );

  const summary = selected.length === 0 ? 'All' : selected.length === 1 ? label(selected[0]) : 'Multiple selections';
  const dropdown = strProp(objs, 'data', 'mode') === 'Dropdown';
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {(boolProp(objs, 'header', 'show') ?? true) && (
        <div
          style={{
            color: strProp(objs, 'header', 'fontColor') ?? theme.color,
            fontSize: pt(numProp(objs, 'header', 'textSize') ?? theme.fontSize),
            fontFamily: strProp(objs, 'header', 'fontFamily') ?? theme.fontFace,
            whiteSpace: 'nowrap',
          }}
        >
          {item.displayName}
        </div>
      )}
      {dropdown ? (
        <>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            style={{ ...itemStyle, textAlign: 'left', background: 'transparent', border: 0, borderBottom: '1px solid #C8CCD2', padding: '1px 2px', cursor: 'pointer' }}
          >
            {summary} ▾
          </button>
          {open && (
            <div style={{ position: 'absolute', top: '100%', left: 0, minWidth: '100%', maxHeight: 240, display: 'flex', zIndex: 10, background: '#FFFFFF', border: '1px solid #C8CCD2', boxShadow: '0 2px 6px rgba(0,0,0,.15)' }}>
              {list}
            </div>
          )}
        </>
      ) : list}
    </div>
  );
}
