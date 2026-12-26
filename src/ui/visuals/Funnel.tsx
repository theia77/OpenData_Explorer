import type { CSSProperties } from 'react';
import { pt, strProp, numProp, themeColor, boolProp } from '../theme';
import { percent } from './additive';
import { chartModel, DIMMED, highlightOnClick } from './BarColumn';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { capNote, MAX_RENDERED, useVisualData } from './useVisualData';

/** Centred bars, each as wide as its value beside the largest; what is left of the first stands in its tooltip. */
export function Funnel(props: VisualProps) {
  const data = useVisualData(props, { chart: 'filter' });
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;
  const m = chartModel(props, data);
  if ('unsupported' in m) return <Placeholder reason={m.unsupported} />;
  const [s] = m.series;
  const values = s.values.map((v) => (typeof v === 'number' ? v : 0));
  if (values.some((v) => v < 0)) return <Placeholder reason="a funnel with negative values" />;

  const objs = props.visual.objects;
  const label = props.project.report.theme.textClasses.label ?? {};
  const style: CSSProperties = {
    color: strProp(objs, 'labels', 'color') ?? label.color, fontSize: pt(numProp(objs, 'labels', 'fontSize') ?? label.fontSize), fontFamily: label.fontFace,
  };
  const max = values.reduce((a, b) => Math.max(a, b), 0);
  const picked = m.selected?.some(Boolean);
  const click = highlightOnClick(props, data.spec, m.categories);
  const labels = boolProp(objs, 'labels', 'show') ?? true;
  return (
    <div className="odx-funnel" style={style}>
      <ul className="odx-funnel__list">
        {values.slice(0, MAX_RENDERED).map((v, i) => {
          const text = s.label(s.values[i]);
          const share = values[0] > 0 && i > 0 ? `, ${percent(v / values[0])} of ${m.categoryText[0]}` : '';
          return (
            <li key={i} className="odx-funnel__row">
              <span className="odx-funnel__name" title={m.categoryText[i]}>{m.categoryText[i]}</span>
              <button
                type="button" className="odx-funnel__track" aria-label={`${m.categoryText[i]}: ${text}${share}`} title={`${m.categoryText[i]}: ${text}${share}`}
                aria-pressed={m.selected?.[i] ?? false} onClick={(e) => click(i, e.ctrlKey || e.metaKey)}
              >
                <span className="odx-funnel__bar" style={{ width: `${max > 0 ? (v / max) * 100 : 0}%`, background: s.color ?? themeColor(props.project.report.theme, 0), opacity: picked && !m.selected![i] ? DIMMED : 1 }} />
              </button>
              {labels && <span className="odx-funnel__value">{text}</span>}
            </li>
          );
        })}
      </ul>
      {values.length > MAX_RENDERED && <div className="odx-matrix__note">{capNote(values.length, 'values', props.grouping)}</div>}
    </div>
  );
}
