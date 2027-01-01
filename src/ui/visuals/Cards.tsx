import type { CSSProperties } from 'react';
import { colourFor, decode } from '../../builder/conditional';
import { sameFieldRef } from '../../builder/report';
import { formatValue, tidyDecimal } from '../../format/format';
import type { FieldRef, Literal } from '../../report/types';
import { boolProp, numProp, pt, ruleColour, strProp, themeColor } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, fieldFormat, labelFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

type Json = any; // PBIR JSON

/** Several values side by side, each over its name. */
export function MultiValueCard(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const { project, visual, grouping } = props;
  const { textClasses: tc } = project.report.theme;
  const fmt = labelFormat(visual.objects, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const row = data.result.rows[0] ?? {};
  let cards: { name: string; text: string }[];
  try {
    cards = roleItems(data.spec, 'Data').map((c) => {
      const v = row[c.key] ?? null;
      return { name: c.displayName, text: v === null ? '(Blank)' : fmt(v, fieldFormat(project.model, c.field), typeof v === 'number' ? v : 0) };
    });
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }
  if (!project.dataset) return <PowerBiCards {...props} cards={cards} row={(f) => row[roleItems(data.spec, 'Data').find((c) => sameFieldRef(c.field, f))?.key ?? ''] ?? null} />;
  return (
    <ul className="odx-cards" style={{ borderColor: ruleColour(project.report.theme) }}>
      {cards.map((c, i) => (
        <li key={i} className="odx-cards__card">
          <span data-role="callout" className="odx-cards__value" style={{ color: tc.callout?.color, fontSize: pt((tc.callout?.fontSize ?? 28) * (cards.length > 1 ? 0.8 : 1)), fontFamily: tc.callout?.fontFace }}>{c.text}</span>
          <span style={{ color: tc.label?.color, fontSize: pt(tc.label?.fontSize), fontFamily: tc.label?.fontFace }}>{c.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** The same, in the sizes, colours and order a Power BI file gives them. */
function PowerBiCards({ project, visual, cards, row }: VisualProps & { cards: { name: string; text: string }[]; row: (f: FieldRef) => Literal }) {
  const objs = visual.objects;
  const { callout = {}, label = {} } = project.report.theme.textClasses;
  const rule = decode((objs as Json).value?.[0]?.properties?.fontColor?.solid?.color?.expr, visual);
  const face = (obj: string, usual: { fontSize?: number; fontFace?: string; color?: string }): CSSProperties => ({
    color: strProp(objs, obj, 'fontColor') ?? usual.color, fontSize: pt(numProp(objs, obj, 'fontSize') ?? usual.fontSize),
    fontFamily: strProp(objs, obj, 'fontFamily') ?? (usual.fontFace && `${usual.fontFace}, "Segoe UI", sans-serif`),
    fontWeight: boolProp(objs, obj, 'bold') ? 'bold' : undefined, fontStyle: boolProp(objs, obj, 'italic') ? 'italic' : undefined,
    textAlign: (strProp(objs, obj, 'horizontalAlignment') ?? 'left') as CSSProperties['textAlign'],
  });
  const ruled = rule && colourFor(rule.paint, row(rule.by), undefined);
  const named = boolProp(objs, 'label', 'show') ?? true;
  const above = strProp(objs, 'label', 'position') === 'aboveValue';
  return (
    <ul className="odx-pbi-cards">
      {cards.map((c, i) => {
        const name = named && <span key="name" style={face('label', label)}>{c.name}</span>;
        return (
          <li key={i}>
            {above && name}
            <span key="value" data-role="callout" style={{ lineHeight: 1.2, ...face('value', callout), ...(ruled ? { color: ruled } : {}) }}>{c.text}</span>
            {!above && name}
          </li>
        );
      })}
    </ul>
  );
}

/** A card per row of the data, with the row's fields side by side. */
export function MultiRowCard(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const { project, grouping } = props;
  const { theme } = project.report;
  const label = theme.textClasses.label ?? {};
  const cols = roleItems(data.spec, 'Values').map((c) => ({ ...c, fs: fieldFormat(project.model, c.field) }));
  const { rows } = data.result;
  const text = (v: Literal, c: (typeof cols)[number]) => (v === null ? '(Blank)' : formatValue(typeof v === 'number' && !c.fs && c.field.kind !== 'column' ? tidyDecimal(v) : v, c.fs, grouping));
  return (
    <div className="odx-rowcards" style={{ color: label.color, fontSize: pt(label.fontSize), fontFamily: label.fontFace }}>
      <ul>
        {rows.slice(0, MAX_RENDERED).map((r, i) => (
          <li key={i} style={{ borderLeftColor: themeColor(theme, 0), borderBottomColor: ruleColour(theme) }}>
            {cols.map((c) => <span key={c.key} className="odx-rowcards__field"><b>{text(r[c.key] ?? null, c)}</b><span>{c.displayName}</span></span>)}
          </li>
        ))}
      </ul>
      {rows.length > MAX_RENDERED && <div className="odx-matrix__note">{capNote(rows.length, 'rows', grouping)}</div>}
    </div>
  );
}
