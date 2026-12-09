import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import { exportNodePng, exportReportPdf } from '../export/export';
import { Canvas } from './Canvas';
import { createExportTracker, type ExportTracker } from './exportState';
import { FilterPane } from './FilterPane';
import { emptyInteractionState, reduceInteraction } from './interaction';
import type { InteractionState } from '../query/visualQuery';
import type { Page } from '../report/types';
import { PageList } from './PageList';
import { outspaceColor } from './theme';

interface Props {
  project: LoadedProject;
  grouping: Grouping;
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const fileSafe = (s: string) => s.replace(/[\/:*?"<>|]+/g, '_').trim() || 'report';

/**
 * An off-screen canvas of one page at its own size, for the PDF. Calls `onReady` with the canvas element once every
 * visual on it has finished loading (no spinners).
 */
function ExportStage({ project, page, state, grouping, tracker, onReady }: {
  project: LoadedProject; page: Page; state: InteractionState; grouping: Grouping; tracker: ExportTracker;
  onReady: (el: HTMLElement) => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      await tracker.whenReady();
      await nextFrame(); // let charts paint the data they just received
      await nextFrame();
      if (live && canvas.current) onReady(canvas.current);
    })();
    return () => { live = false; };
  }, [tracker, page, onReady]);
  return (
    <div aria-hidden="true" style={{ position: 'fixed', left: -100000, top: 0, width: page.width, height: page.height, pointerEvents: 'none' }}>
      <Canvas project={project} page={page} state={state} dispatch={noop} grouping={grouping} tracker={tracker} canvasRef={canvas} />
    </div>
  );
}
const noop = () => {};

/** The opened report: page list, the current page's canvas, and any load issues (shown, never blocking). */
export function ReportView({ project, grouping }: Props) {
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [state, dispatch] = useReducer(reduceInteraction, project.report, emptyInteractionState);
  const { pages } = project.report;
  const liveCanvas = useRef<HTMLDivElement>(null);
  const stageTracker = useMemo(createExportTracker, []);
  const [stagePage, setStagePage] = useState<Page>();
  const stageResolve = useRef<(el: HTMLElement) => void>();
  const [exporting, setExporting] = useState<'png' | 'pdf'>();
  /** The interaction state when the PDF started: the live UI cannot disturb the pages being rendered. */
  const [stageState, setStageState] = useState<InteractionState>();
  const abort = useRef<AbortController>();
  const [exportError, setExportError] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const page = pages[current];
  const selectPage = (i: number) => {
    setCurrent(i);
    setSelected(undefined);
    dispatch({ type: 'page', name: pages[i].name });
  };

  const onStageReady = useRef((el: HTMLElement) => stageResolve.current?.(el)).current;
  const runExport = async (kind: 'png' | 'pdf', job: () => Promise<void>) => {
    setMenuOpen(false);
    setExportError(undefined);
    setExporting(kind);
    try {
      await job();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setExportError(e instanceof Error ? e.message : String(e));
    } finally {
      stageResolve.current = undefined;
      abort.current = undefined;
      setStagePage(undefined);
      setStageState(undefined);
      setExporting(undefined);
    }
  };
  const reportName = fileSafe(project.project.name);
  const exportPagePng = () => runExport('png', () => exportNodePng(liveCanvas.current!, `${reportName} - ${fileSafe(page.displayName)}.png`));
  const exportPdf = () => {
    const ac = new AbortController();
    abort.current = ac;
    setStageState(state);
    return runExport('pdf', () => exportReportPdf(
    (name) => new Promise<HTMLElement>((resolve) => {
      stageResolve.current = resolve;
      setStagePage(pages.find((p) => p.name === name));
    }),
      pages, `${reportName}.pdf`, ac.signal,
    ));
  };

  return (
    <div className="report-view" style={{ display: 'flex', height: '100vh', fontFamily: '"Segoe UI", sans-serif' }}>
      <aside style={{ width: 180, flex: 'none', background: '#F0F1F3', borderRight: '1px solid #DADDE1', overflowY: 'auto' }}>
        <h2 style={{ fontSize: 13, margin: '10px' }}>{project.project.name}</h2>
        <div style={{ margin: '0 10px 8px', position: 'relative' }}>
          <button aria-haspopup="menu" aria-expanded={menuOpen} disabled={exporting !== undefined || !page} onClick={() => setMenuOpen(!menuOpen)}>
            {exporting ? 'Exporting\u2026' : 'Export'}
          </button>
          {menuOpen && (
            <div role="menu" style={{ position: 'absolute', zIndex: 2000, background: '#fff', border: '1px solid #DADDE1', boxShadow: '0 2px 8px #0003', minWidth: 150 }}>
              <button role="menuitem" style={{ display: 'block', width: '100%', textAlign: 'left' }} onClick={exportPagePng}>This page as PNG</button>
              <button role="menuitem" style={{ display: 'block', width: '100%', textAlign: 'left' }} onClick={exportPdf}>Report as PDF</button>
            </div>
          )}
          {exportError && <div role="alert" style={{ fontSize: 12, color: '#A4262C' }}>Export failed: {exportError}</div>}
        </div>
        <PageList pages={pages} current={current} onSelect={selectPage} />
      </aside>
      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: outspaceColor(project.report.theme) }}>
        {project.layoutOnlyReason !== undefined && (
          <div role="status" className="load-issues" style={{ background: '#FFF8E1', borderBottom: '1px solid #E8D9A8', padding: '4px 10px', fontSize: 13 }}>
            {project.layoutOnlyReason}
          </div>
        )}
        {project.layoutOnlyReason === undefined && (project.layoutOnly || project.issues.length > 0) && (
          <details className="load-issues" open={project.layoutOnly} style={{ background: '#FFF8E1', borderBottom: '1px solid #E8D9A8', padding: '4px 10px', fontSize: 13 }}>
            <summary>
              {project.layoutOnly ? 'No data could be loaded: the report shows its layout only. ' : ''}
              {project.issues.length} issue{project.issues.length === 1 ? '' : 's'} while loading
            </summary>
            <ul style={{ margin: '4px 0' }}>
              {project.issues.map((i, k) => <li key={k}><strong>{i.where}</strong>: {i.reason}</li>)}
            </ul>
          </details>
        )}
        <div style={{ flex: 1, minHeight: 0, padding: 12 }}>
          {page
            ? (
              <Canvas
                key={page.name} project={project} page={page} state={state} dispatch={dispatch} grouping={grouping}
                selected={selected} onSelect={setSelected} menus canvasRef={liveCanvas}
              />
            )
            : <p>This report has no pages.</p>}
        </div>
      </main>
      {page && (
        <aside style={{ width: 240, flex: 'none', background: '#F0F1F3', borderLeft: '1px solid #DADDE1', overflowY: 'auto' }}>
          <FilterPane
            project={project} page={page} visual={page.visuals.find((v) => v.name === selected)}
            state={state} dispatch={dispatch} grouping={grouping}
          />
        </aside>
      )}
      {exporting === 'pdf' && (
        <div
          role="dialog" aria-modal="true" aria-label="Exporting PDF"
          style={{ position: 'fixed', inset: 0, zIndex: 5000, background: '#000A', display: 'grid', placeItems: 'center' }}
        >
          <div style={{ background: '#fff', padding: 20, borderRadius: 4, textAlign: 'center', font: '14px "Segoe UI", sans-serif' }}>
            <p style={{ margin: '0 0 12px' }}>
              {stagePage ? `Rendering page ${pages.indexOf(stagePage) + 1} of ${pages.length}: ${stagePage.displayName}` : 'Preparing PDF…'}
            </p>
            <button onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
        </div>
      )}
      {stagePage && (
        <ExportStage
          key={stagePage.name} project={project} page={stagePage} state={stageState ?? state} grouping={grouping}
          tracker={stageTracker} onReady={onStageReady}
        />
      )}
    </div>
  );
}
