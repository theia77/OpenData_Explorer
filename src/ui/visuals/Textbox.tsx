import type { CSSProperties } from 'react';
import type { VisualProps } from './registry';

type Json = any; // paragraphs are PBIR JSON

/** Static text: `objects.general[0].properties.paragraphs`, one block per paragraph, one span per text run. */
export function Textbox({ visual, project }: VisualProps) {
  const paragraphs: Json[] = (visual.objects as Json)?.general?.[0]?.properties?.paragraphs ?? [];
  const label = project.report.theme.textClasses.label ?? {};
  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', fontFamily: label.fontFace ?? 'Segoe UI', color: label.color }}>
      {paragraphs.map((p, i) => (
        <p key={i} style={{ margin: 0, textAlign: p?.horizontalTextAlignment, minHeight: '1em' }}>
          {(p?.textRuns ?? []).map((r: Json, j: number) => (
            <span key={j} style={runStyle(r?.textStyle)}>{String(r?.value ?? '')}</span>
          ))}
        </p>
      ))}
    </div>
  );
}

function runStyle(s: Json): CSSProperties {
  const out: CSSProperties = {};
  if (typeof s?.fontWeight === 'string') out.fontWeight = s.fontWeight;
  if (typeof s?.fontSize === 'string') out.fontSize = s.fontSize;
  if (typeof s?.color === 'string') out.color = s.color;
  if (typeof s?.fontFamily === 'string') out.fontFamily = s.fontFamily;
  if (typeof s?.fontStyle === 'string') out.fontStyle = s.fontStyle;
  if (typeof s?.textDecoration === 'string') out.textDecoration = s.textDecoration;
  return out;
}
