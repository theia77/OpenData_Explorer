import { formatValue, tidyDecimal } from '../../format/format';
import type { Literal } from '../../report/types';
import { pt, ruleColour, themeColor } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, fieldFormat, labelFormat, MAX_RENDERED, roleItems, useVisualData } from './useVisualData';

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
