import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import { actionOf, lookOf, pictureOf, settingOf, type ElementAction, type ElementLook } from '../../builder/elements';
import type { Report } from '../../report/types';
import { pt } from '../theme';
import type { VisualProps } from './registry';

/** Carries out what a shape, picture or button does. `editing`: a click selects it, and Ctrl+click carries it out. */
export const ElementActionContext = createContext<{ run: (a: ElementAction) => void; editing: boolean; /** Something picked in a slicer waits for the Apply button. */ pending?: boolean } | undefined>(undefined);

/** What a click does, in words. */
export function describeAction(a: ElementAction, report: Report): string {
  switch (a.type) {
    case 'page': return `Go to ${report.pages.find((p) => p.name === a.page)?.displayName ?? 'a page that was deleted'}`;
    case 'back': return 'Go back to the page before';
    case 'web': return a.url ? `Open ${a.url}` : 'Open a web address (none written yet)';
    case 'clearSlicers': return "Clear this page's slicers";
    case 'applySlicers': return 'Apply what is picked in the slicers';
    case 'bookmark': return `Show ${report.bookmarks?.find((b) => b.name === a.bookmark)?.displayName ?? 'a bookmark that was deleted'}`;
  }
}

/** The outline of a shape in a box, half the line's width inside it so that nothing is cut off. */
function path({ shape, line, weight }: ElementLook, w: number, h: number): string {
  const m = line ? weight / 2 : 0;
  const [l, t, r, b, cx, cy] = [m, m, Math.max(m, w - m), Math.max(m, h - m), w / 2, h / 2];
  switch (shape) {
    case 'rectangle': return `M${l},${t}H${r}V${b}H${l}Z`;
    case 'rectangleRounded': {
      const q = Math.max(0, Math.min(8, (r - l) / 2, (b - t) / 2));
      return `M${l + q},${t}H${r - q}A${q},${q} 0 0 1 ${r},${t + q}V${b - q}A${q},${q} 0 0 1 ${r - q},${b}H${l + q}A${q},${q} 0 0 1 ${l},${b - q}V${t + q}A${q},${q} 0 0 1 ${l + q},${t}Z`;
    }
    case 'oval': return `M${l},${cy}A${(r - l) / 2},${(b - t) / 2} 0 0 1 ${r},${cy}A${(r - l) / 2},${(b - t) / 2} 0 0 1 ${l},${cy}Z`;
    case 'triangle': return `M${cx},${t}L${r},${b}H${l}Z`;
    case 'diamond': return `M${cx},${t}L${r},${cy}L${cx},${b}L${l},${cy}Z`;
    case 'arrow': {
      const head = Math.min((r - l) / 2, b - t);
      const arm = (b - t) / 4;
      return `M${l},${t + arm}H${r - head}V${t}L${r},${cy}L${r - head},${b}V${b - arm}H${l}Z`;
    }
    case 'line': return `M0,${cy}H${w}`;
  }
}

function Drawing({ look, width, height }: { look: ElementLook; width: number; height: number }) {
  // Turned a quarter, a shape is drawn for the box on its side, so it always fills the one it has.
  const side = look.rotation % 180 !== 0;
  const [w, h] = side ? [height, width] : [width, height];
  return (
    <svg aria-hidden="true" width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, display: 'block' }}>
      <path
        d={path(look, w, h)} transform={`translate(${width / 2} ${height / 2}) rotate(${look.rotation}) translate(${-w / 2} ${-h / 2})`}
        fill={look.fill ?? 'none'} fillOpacity={1 - look.transparency / 100} stroke={look.line ?? 'none'} strokeWidth={look.line ? look.weight : 0} vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const FIT = { Fit: 'contain', Fill: 'cover', Stretch: 'fill' } as const;

export function Element({ project, visual }: VisualProps) {
  const actions = useContext(ElementActionContext);
  const action = actionOf(visual);
  let inside: ReactNode;
  let name = '';
  if (visual.type === 'image') {
    const src = pictureOf(visual);
    name = String(settingOf(visual, 'general.altText') ?? '');
    inside = src && (
      <img
        src={src} alt={name} draggable={false}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: FIT[(settingOf(visual, 'imageScaling.imageScalingType') ?? 'Fit') as keyof typeof FIT] }}
      />
    );
  } else {
    const look = lookOf(visual, project.report.theme);
    name = look.text;
    inside = (
      <>
        <Drawing look={look} width={visual.width} height={visual.height} />
        {look.text && (
          <span
            className="odx-element__text"
            style={{ color: look.textColour, fontSize: pt(look.fontSize), fontWeight: look.bold ? 'bold' : undefined, textAlign: look.align }}
          >
            {look.text}
          </span>
        )}
      </>
    );
  }
  if (!action || !actions) return <div className="odx-element">{inside}</div>;
  const does = describeAction(action, project.report);
  const run = (e: MouseEvent) => { e.stopPropagation(); actions.run(action); };
  if (actions.editing) {
    return <div className="odx-element" title={`${does}: Ctrl+click`} onClick={(e) => { if (e.ctrlKey || e.metaKey) run(e); }}>{inside}</div>;
  }
  return <button type="button" disabled={action.type === 'applySlicers' && !actions.pending} className="odx-element odx-element--button" title={does} aria-label={name || does} onClick={run}>{inside}</button>;
}
