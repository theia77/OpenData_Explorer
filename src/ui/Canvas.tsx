import {
  useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent,
  type ReactNode, type Ref,
} from 'react';
import { sameFieldRef, titledAs, type Rect } from '../builder/report';
import { isElement, isSlicer } from '../builder/roles';
import { drillFields, drillInto, drillOf, drillView } from '../query/drill';
import { DrillBar, drillPath } from './DrillBar';
import { EXPORT_IGNORE_ATTR } from '../export/export';
import { draggedField, endFieldDrag, type FieldDrag } from './builder/fieldDrag';
import { dragRect, GRID, HANDLES, nudgeRect, type Handle } from './builder/geometry';
import type { PageView } from './view/prefs';
import type { MenuItem } from './kit';
import type { LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import type { InteractionState } from '../query/visualQuery';
import type { Page, Visual } from '../report/types';
import type { InteractionAction } from './interaction';
import { createExportTracker, ExportTrackerContext, type ExportTracker } from './exportState';
import { activeFilters, FilterMark, type ActiveFilters } from './FilterMark';
import { VisualMenu } from './VisualMenu';
import { boolProp, DEFAULT_VISUAL_BORDER, numProp, pageBackground, pt, strProp, withTransparency } from './theme';
import { Placeholder } from './visuals/Placeholder';
import { FIT, StoredPicture } from './visuals/PowerBiElement';
import { elementRegistry, powerBiElements, visualRegistry } from './visuals/registry';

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
  /** Makes the page editable (a built report): visuals move, resize, take keys and dropped fields. */
  editing?: CanvasEditing;
  /** Shown in place of a visual that has nothing to show yet (a built visual without its fields), if anything. */
  renderEmpty?: (visual: Visual) => ReactNode | undefined;
  /** How the page is shown and edited (the View tab); without it, fit to the page with no grid or lock. */
  view?: CanvasView;
}

export interface CanvasView {
  gridlines?: boolean;
  /** Mouse moves and resizes land on the grid. */
  snap?: boolean;
  /** No moving or resizing. */
  lock?: boolean;
  fit?: PageView;
  /** A chosen size (1 = 100%); wins over `fit`. */
  zoom?: number;
  /** Told the size the page is drawn at. */
  onScale?: (scale: number) => void;
}

/** What an editable canvas asks of its owner. Rectangles are in page pixels. */
export interface CanvasEditing {
  onRect: (visual: string, rect: Rect) => void;
  onRemove: (visual: string) => void;
  onDuplicate: (visual: string) => void;
  /** A field dropped on a visual (`visual`) or on empty page space (`at`, the drop point). */
  onDropField: (drag: FieldDrag, target: { visual: string } | { at: { x: number; y: number } }) => void;
  /** The accessible name of a visual on the canvas. */
  describe: (visual: Visual) => string;
  /** Extra items of a visual's header menu (Duplicate, Delete). */
  menuItems?: (visual: Visual) => MenuItem[];
}

/**
 * The click that ends a drag (on the visual, or on the page if the pointer left it) neither selects nor reaches a
 * chart; one that never comes mustn't swallow a later click.
 */
function swallowNextClick() {
  const stop = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
}

/** Elements inside a visual that keep the pointer to themselves (no move starts there). */
const INTERACTIVE = 'input, select, textarea, button, a, label, [role="menu"], .odx-visualmenu, .odx-handle';

/** The visual container: position, background, border, padding, title and subtitle (`visualContainerObjects`). */
function VisualFrame({ page, visual, selected, onSelect, menu, children, editing, scale, lock, grid, filtered, built, drilled, drillBar }: {
  page: Page; visual: Visual; selected: boolean; onSelect?: (visual: string | undefined) => void; menu: boolean; children: ReactNode;
  editing?: CanvasEditing; scale: number; lock: boolean; grid: number;
  /** The filters in force on the visual, and whether the report was built here (its filter icons then always show). */
  filtered: ActiveFilters[]; built: boolean;
  /** A drilled chart's place, under its title, and the buttons that move it. */
  drilled?: string; drillBar?: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [live, setLive] = useState<Rect>();
  const [dropping, setDropping] = useState(false);
  const vc = visual.vcObjects;
  const rect = live ?? visual;
  const free = isSlicer(visual.type) || (built && isElement(visual.type));
  // The handles lie half outside the frame: while they are there, only what is in the frame is cut off at its edge.
  const handles = editing !== undefined && !lock && selected;
  const style: CSSProperties = {
    position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: rect.height,
    zIndex: menuOpen ? 2_147_483_647 : visual.z, // an open menu reaches over the visuals next to it
    boxSizing: 'border-box', display: 'flex', flexDirection: 'column',
    overflow: free || handles || menuOpen ? 'visible' : 'hidden',
    paddingTop: numProp(vc, 'padding', 'top'), paddingBottom: numProp(vc, 'padding', 'bottom'),
    paddingLeft: numProp(vc, 'padding', 'left'), paddingRight: numProp(vc, 'padding', 'right'),
  };
  const bg = strProp(vc, 'background', 'color');
  if (boolProp(vc, 'background', 'show') !== false && bg) {
    style.background = withTransparency(bg, numProp(vc, 'background', 'transparency'));
  }
  if (boolProp(vc, 'border', 'show')) {
    style.border = `${numProp(vc, 'border', 'width') ?? 1}px solid ${strProp(vc, 'border', 'color') ?? DEFAULT_VISUAL_BORDER}`;
    style.borderRadius = numProp(vc, 'border', 'radius');
  }
  if (boolProp(vc, 'dropShadow', 'show')) {
    const n = (prop: string, usual: number) => numProp(vc, 'dropShadow', prop) ?? usual;
    style.boxShadow = `0 ${n('shadowDistance', 3)}px ${n('shadowBlur', 10)}px ${n('shadowSpread', 0)}px ${withTransparency(strProp(vc, 'dropShadow', 'color') ?? '#000000', n('transparency', 70))}`;
  }
  if (selected && !editing) style.outline = '1px dashed var(--odx-text-2)';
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
          // Clear of the filter icon.
          paddingRight: obj === 'title' && built && filtered.length > 0 ? 32 : undefined,
        }}
      >
        {text}
      </div>
    );
  };
  /** Follows the pointer from a press on the visual (move) or a handle; commits on release. Esc cancels. */
  const startDrag = (e: ReactPointerEvent, mode: Handle | 'move') => {
    if (!editing || lock || e.button !== 0) return;
    const start = { x: visual.x, y: visual.y, width: visual.width, height: visual.height };
    const from = { x: e.clientX, y: e.clientY };
    let moved = mode !== 'move';
    let last: Rect | undefined;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - from.x;
      const dy = ev.clientY - from.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      last = dragRect(start, mode, dx / scale, dy / scale, page, grid);
      setLive(last);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      document.documentElement.classList.remove('odx-dragging-visual');
      if (moved) swallowNextClick();
      if (commit && last) editing.onRect(visual.name, last);
      setLive(undefined);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    if (mode !== 'move') document.documentElement.classList.add('odx-dragging-visual');
    onSelect?.(visual.name);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!editing || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest(INTERACTIVE)) return;
    // A press on a scrollbar (a table's or slicer's) scrolls; it doesn't move the visual.
    const ox = e.nativeEvent.offsetX;
    const oy = e.nativeEvent.offsetY;
    if (t.clientWidth > 0 && typeof ox === 'number' && (ox > t.clientWidth || oy > t.clientHeight)) return;
    startDrag(e, 'move');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!editing || e.target !== e.currentTarget) return;
    const step = e.shiftKey ? 10 : 1;
    const nudged = lock ? undefined : nudgeRect(visual, e.key, step, page);
    if (nudged) {
      e.preventDefault();
      editing.onRect(visual.name, nudged);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      editing.onRemove(visual.name);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      editing.onDuplicate(visual.name);
    } else if (e.key === 'Escape' && selected) {
      e.preventDefault();
      e.stopPropagation();
      onSelect?.(undefined);
    }
  };

  const acceptsDrop = (e: DragEvent) => editing && draggedField(e) !== undefined;
  const cls = ['visual', selected && 'visual--selected', editing && 'visual--editable', live && 'visual--dragging', filtered.length > 0 && 'visual--filtered', dropping && 'visual--drop']
    .filter(Boolean).join(' ');
  return (
    <div
      ref={frame}
      className={cls}
      data-visual={visual.name}
      style={style}
      tabIndex={editing ? 0 : undefined}
      role={editing ? 'group' : undefined}
      aria-roledescription={editing ? 'visual' : undefined}
      aria-label={editing ? editing.describe(visual) : undefined}
      onFocus={editing ? (e) => { if (e.target === e.currentTarget && !selected) onSelect?.(visual.name); } : undefined}
      onKeyDown={editing ? onKeyDown : undefined}
      onPointerDown={editing ? onPointerDown : undefined}
      onClick={(e) => { e.stopPropagation(); onSelect?.(visual.name); }}
      onDragOver={editing ? (e) => {
        if (!acceptsDrop(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setDropping(true);
      } : undefined}
      onDragLeave={editing ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); } : undefined}
      onDrop={editing ? (e) => {
        const drag = draggedField(e);
        setDropping(false);
        if (!drag) return;
        e.preventDefault();
        e.stopPropagation();
        endFieldDrag();
        editing.onDropField(drag, { visual: visual.name });
      } : undefined}
    >
      {heading('title')}
      {heading('subTitle')}
      {drilled && <div className="odx-drillpath">{drilled}</div>}
      <div className="odx-visual-body" style={{ flex: 1, minHeight: 0, position: 'relative', overflow: handles && !free ? 'hidden' : undefined }}>{children}</div>
      {filtered.length > 0 && <FilterMark active={filtered} always={built} />}
      {menu && drillBar}
      {menu && (
        <VisualMenu
          frame={frame} page={page} visual={visual} onOpenChange={setMenuOpen}
          extraItems={editing?.menuItems?.(visual)}
        />
      )}
      {handles && HANDLES.map((h) => (
        <div
          key={h} {...{ [EXPORT_IGNORE_ATTR]: '' }} aria-hidden="true"
          className={`odx-handle odx-handle--${h}`} data-handle={h}
          onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); startDrag(e, h); }}
        />
      ))}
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
export function Canvas({ project, page, state, dispatch, grouping, selected, onSelect, menus = false, canvasRef, tracker, editing, renderEmpty, view = {} }: Props) {
  const ownTracker = useMemo(createExportTracker, []);
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [fitted, setFitted] = useState(1);
  /** The charts where a click goes down a level instead of highlighting. */
  const [clickDrills, setClickDrills] = useState<ReadonlySet<string>>(new Set());
  const { fit: pageView = 'page', zoom, onScale } = view;
  const scale = zoom ?? fitted;

  useEffect(() => {
    const el = outer.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const wide = el.clientWidth / page.width;
      const s = pageView === 'actual' ? 1 : pageView === 'width' ? wide : Math.min(wide, el.clientHeight / page.height);
      if (s > 0 && Number.isFinite(s)) setFitted(s);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, [page.width, page.height, pageView]);
  useEffect(() => { onScale?.(scale); }, [scale, onScale]);

  const behind = page.background;
  // Group containers draw nothing; their children are positioned on the page themselves.
  const visuals = page.visuals.filter((v) => v.type !== 'visualGroup' && !isHidden(v, page)).sort((a, b) => a.z - b.z);
  return (
    <ExportTrackerContext.Provider value={tracker ?? ownTracker}>
    <div
      ref={outer} className="canvas-outer"
      // The page fitted whole never scrolls; fitted to the width it keeps room for its scrollbar, so the size settles.
      style={{
        width: '100%', height: '100%', display: 'flex', position: 'relative',
        overflow: zoom === undefined && pageView === 'page' ? 'hidden' : 'auto',
        scrollbarGutter: zoom === undefined && pageView === 'width' ? 'stable' : undefined,
      }}
    >
      {/* The room the page takes at this size; the margins centre it and keep every edge reachable by scrolling. */}
      <div style={{ position: 'relative', flex: 'none', margin: 'auto', width: page.width * scale, height: page.height * scale }}>
      <div
        ref={(el) => {
          inner.current = el;
          if (typeof canvasRef === 'function') canvasRef(el);
          else if (canvasRef) (canvasRef as { current: HTMLDivElement | null }).current = el;
        }}
        className={editing ? 'canvas canvas--editing' : 'canvas'}
        style={{
          position: 'absolute', left: 0, top: 0, width: page.width, height: page.height,
          transform: `scale(${scale})`, transformOrigin: '0 0',
          background: behind?.colour ? withTransparency(behind.colour, behind.transparency) : pageBackground(project.report.theme), color: project.report.theme.foreground,
          fontFamily: '"Segoe UI", sans-serif',
          ['--odx-canvas-scale' as string]: scale,
        }}
        onClick={() => onSelect?.(undefined)}
        onDragOver={editing ? (e) => {
          if (!draggedField(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        } : undefined}
        onDrop={editing ? (e) => {
          const drag = draggedField(e);
          if (!drag) return;
          e.preventDefault();
          endFieldDrag();
          const box = inner.current?.getBoundingClientRect();
          const at = { x: Math.round((e.clientX - (box?.left ?? 0)) / scale), y: Math.round((e.clientY - (box?.top ?? 0)) / scale) };
          editing.onDropField(drag, { at });
        } : undefined}
      >
        {behind?.picture && (
          <StoredPicture
            project={project} name={behind.picture}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: behind.scaling === 'Normal' ? 'none' : behind.scaling === 'Fill' ? 'fill' : FIT[behind.scaling ?? 'Fit'], opacity: 1 - behind.transparency / 100, pointerEvents: 'none' }}
          />
        )}
        {view.gridlines && (
          <div {...{ [EXPORT_IGNORE_ATTR]: '' }} aria-hidden="true" className="odx-gridlines" style={{ backgroundSize: `${GRID}px ${GRID}px` }} />
        )}
        {visuals.map((whole) => {
          const v = titledAs(whole, drillView(whole, state.drill));
          const levels = whole.unsupported ? [] : drillFields(whole);
          const at = drillOf(whole, state.drill);
          const mode = clickDrills.has(whole.name);
          const act = (a: InteractionAction) => {
            const down = mode && at.level < levels.length - 1 && a.type === 'highlight' && a.source === v.name && sameFieldRef(a.field, levels[at.level].field);
            dispatch(down ? { type: 'drill', visual: v.name, to: drillInto(at, a.value) } : a);
          };
          const Visual = visualRegistry[v.type] ?? (project.dataset ? elementRegistry : powerBiElements)?.[v.type];
          const empty = renderEmpty?.(whole);
          return (
            <VisualFrame
              key={v.name} page={page} visual={v} menu={menus} selected={v.name === selected} onSelect={onSelect}
              editing={editing} scale={scale} lock={view.lock === true} grid={view.snap ? GRID : 1}
              built={project.dataset !== undefined}
              drilled={levels.length > 0 ? drillPath(whole, state, project, grouping) : undefined}
              drillBar={levels.length > 0 && !empty && (
                <DrillBar
                  visual={whole} state={state} mode={mode} onDrill={(to) => dispatch({ type: 'drill', visual: v.name, to })}
                  onMode={(on) => setClickDrills((s) => new Set(on ? [...s, v.name] : [...s].filter((n) => n !== v.name)))}
                />
              )}
              filtered={empty || v.type === 'textbox' || Object.keys(v.roles).length === 0 ? [] : activeFilters(project.report, page, v, state)}
            >
              {empty ?? (!Visual ? <Placeholder reason={`visual type ${v.type || '(none)'}`} />
                : v.unsupported ? <Placeholder reason={v.unsupported} />
                  : <Visual project={project} page={page} visual={v} state={state} dispatch={act} grouping={grouping} />)}
            </VisualFrame>
          );
        })}
      </div>
      </div>
    </div>
    </ExportTrackerContext.Provider>
  );
}
