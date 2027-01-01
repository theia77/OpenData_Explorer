import { boolProp, numProp, pt, strProp } from '../theme';
import { Placeholder, Spinner } from './Placeholder';
import type { VisualProps } from './registry';
import { fieldFormat, labelFormat, roleItems, useVisualData } from './useVisualData';

/** Left to choose the unit itself, Power BI's card writes smaller values whole. */
const WHOLE_BELOW = 10_000;

/** A single measure value (the callout) with its field name underneath. BLANK shows as empty text. */
export function Card(props: VisualProps) {
  const data = useVisualData(props);
  if (data.status === 'loading') return <Spinner />;
  if (data.status === 'unsupported') return <Placeholder reason={data.reason} />;

  const { project, visual, grouping } = props;
  const objs = visual.objects;
  const fmt = labelFormat(objs, 'labels', grouping);
  if ('unsupported' in fmt) return <Placeholder reason={fmt.unsupported} />;
  const [item] = roleItems(data.spec, 'Values');
  const v = item ? data.result.rows[0]?.[item.key] ?? null : null;
  let text: string;
  try {
    text = item ? fmt(v, fieldFormat(project.model, item.field), typeof v === 'number' && (project.dataset || Math.abs(v) >= WHOLE_BELOW) ? v : 0) : '';
  } catch (e) {
    return <Placeholder reason={e instanceof Error ? e.message : String(e)} />;
  }

  const tc = project.report.theme.textClasses;
  const callout = tc.callout ?? {};
  const label = tc.label ?? {};
  const showLabel = boolProp(objs, 'categoryLabels', 'show') ?? true;
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <div
        data-role="callout"
        style={{
          color: strProp(objs, 'labels', 'color') ?? callout.color,
          fontSize: pt(numProp(objs, 'labels', 'fontSize') ?? callout.fontSize),
          fontFamily: strProp(objs, 'labels', 'fontFamily') ?? callout.fontFace,
          lineHeight: 1.2,
          whiteSpace: 'nowrap',
        }}
      >
        {text}
      </div>
      {showLabel && item && (
        <div
          style={{
            color: strProp(objs, 'categoryLabels', 'color') ?? label.color,
            fontSize: pt(numProp(objs, 'categoryLabels', 'fontSize') ?? label.fontSize),
            fontFamily: strProp(objs, 'categoryLabels', 'fontFamily') ?? label.fontFace,
            whiteSpace: 'nowrap',
          }}
        >
          {item.displayName}
        </div>
      )}
    </div>
  );
}
