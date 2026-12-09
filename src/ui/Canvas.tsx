import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import type { LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import type { InteractionState } from '../query/visualQuery';
import type { Page, Visual } from '../report/types';
import type { InteractionAction } from './interaction';
import { createExportTracker, ExportTrackerContext, type ExportTracker } from './exportState';
import { VisualMenu } from './VisualMenu';
import { boolProp, numProp, pageBackground, pt, strProp } from './theme';
import { Placeholder } from './visuals/Placeholder';
import { visualRegistry } from './visuals/registry';

interface Props {
  project: LoadedProject;
  page: Page;
  state: InteractionState;
  dispatch: (a: InteractionAction) => void;
  grouping: Grouping;
  /** The selected visual (outlined), whose filters the filter pane lists. */
  selected?: string;
  onSelect?: (visual: string | undefined) => void;
  /** Shows each visual's header menu (Export PNG / SVG / data). Off for the off-screen canvas used for the PDF. */
  menus?: boolean;
  /** Receives the page's canvas element (what "This page as PNG" and the PDF capture). */
  canvasRef?: Ref<HTMLDivElement>;
  /** Collects the visuals' loading state and CSV data; a canvas without one makes its own. */
  tracker?: ExportTracker;
}

/** '#RRGGBB' with a Power BI transparency percentage as an rgba() colour. */
function withTransparency(color: string, transparency: number | undefined): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m || !transparency) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${1 - transparency / 100})`;
}

/** The visual container: position, background, border, padding, title and subtitle (`visualContainerObjects`). */
function VisualFrame({ page, visual, selected, onSelect, menu, children }: {
  page: Page; visual: Visual; selected: boolean; onSelect?: (visual: string) => void; menu: boolean; children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const vc = visual.vcObjects;
  const style: CSSProperties = {
    position: 'absolute', left: visual.x, top: visual.y, width: visual.width, height: visual.height, zIndex: visual.z,
    boxSizing: 'border-box', display: 'flex', flexDirection: 'column',
    overflow: visual.type === 'slicer' || menuOpen ? 'visible' : 'hidden',
    paddingTop: numProp(vc, 'padding', 'top'), paddingBottom: numProp(vc, 'padding', 'bottom'),
    paddingLeft: numProp(vc, 'padding', 'left'), paddingRight: numProp(vc, 'padding', 'right'),
  };
  const bg = strProp(vc, 'background', 'color');
  if (boolProp(vc, 'background', 'show') !== false && bg) {
    style.background = withTransparency(bg, numProp(vc, 'background', 'transparency'));
  }
  if (boolProp(vc, 'border', 'show')) {
    style.border = `${numProp(vc, 'border', 'width') ?? 1}px solid ${strProp(vc, 'border', 'color') ?? '#E1E4E8'}`;
    style.borderRadius = numProp(vc, 'border', 'radius');
  }
  if (selected) style.outline = '1px dashed #605E5C';
  const heading = (obj: 'title' | 'subTitle') => {
    if (!boolProp(vc, obj, 'show')) return null;
    const text = strProp(vc, obj, 'text');
    if (!text) return null;
    return (
      <div
        style={{
          color: strProp(vc, obj, 'fontColor'), fontSize: pt(numProp(vc, obj, 'fontSize')),
          fontFamily: strProp(vc, obj, 'fontFamily'), fontWeight: boolProp(vc, obj, 'bold') ? 'bold' : undefined,
          whiteSpace: boolProp(vc, obj, 'titleWrap') ? 'normal' : 'nowrap', flex: 'none',
        }}
      >
        {text}
      </div>
    );
  };
  return (
    <div
      ref={frame}
      className="visual"
      data-visual={visual.name}
      style={style}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={(e) => { e.stopPropagation(); onSelect?.(visual.name); }}
    >
      {heading('title')}
      {heading('subTitle')}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>{children}</div>
      {menu && (hover || selected || menuOpen) && (
        <VisualMenu frame={frame} page={page} visual={visual} open={menuOpen} onOpenChange={setMenuOpen} />
      )}
    </div>
  );
}

const ownHidden = (v: Visual) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;

/** Hidden itself, or inside a hidden visual group (at any depth). */
function isHidden(v: Visual, page: Page): boolean {
  const seen = new Set<string>();
  for (let cur: Visual | undefined = v; cur && !seen.has(cur.name); cur = page.visuals.find((x) => x.name === cur!.parentGroupName)) {
    if (ownHidden(cur)) return true;
    seen.add(cur.name);
    if (cur.parentGroupName === undefined) break;
  }
  return false;
}

/** The page at its own size, scaled to fit the available space (FitToPage), visuals in z order. */
export function Canvas({ project, page, state, dispatch, grouping, selected, onSelect, menus = false, canvasRef, tracker }: Props) {
  const ownTracker = useMemo(createExportTracker, []);
  const outer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = outer.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const s = Math.min(el.clientWidth / page.width, el.clientHeight / page.height);
      if (s > 0 && Number.isFinite(s)) setScale(s);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, [page.width, page.height]);

  // Group containers draw nothing; their children are positioned on the page themselves.
  const visuals = page.visuals.filter((v) => v.type !== 'visualGroup' && !isHidden(v, page)).sort((a, b) => a.z - b.z);
  return (
    <ExportTrackerContext.Provider value={tracker ?? ownTracker}>
    <div ref={outer} className="canvas-outer" style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative' }}>
      <div
        ref={canvasRef}
        className="canvas"
        style={{
          position: 'absolute', left: '50%', top: '50%', width: page.width, height: page.height,
          transform: `translate(-50%, -50%) scale(${scale})`,
          background: pageBackground(project.report.theme), color: project.report.theme.foreground,
          fontFamily: '"Segoe UI", sans-serif',
        }}
        onClick={() => onSelect?.(undefined)}
      >
        {visuals.map((v) => {
          const Visual = visualRegistry[v.type];
          return (
            <VisualFrame key={v.name} page={page} visual={v} menu={menus} selected={v.name === selected} onSelect={onSelect}>
              {!Visual ? <Placeholder reason={`visual type ${v.type || '(none)'}`} />
                : v.unsupported ? <Placeholder reason={v.unsupported} />
                  : <Visual project={project} page={page} visual={v} state={state} dispatch={dispatch} grouping={grouping} />}
            </VisualFrame>
          );
        })}
      </div>
    </div>
    </ExportTrackerContext.Provider>
  );
}
