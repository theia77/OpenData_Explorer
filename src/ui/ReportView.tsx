import { useEffect, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { ChartColumnBig, ChevronDown, Download, FileText, Image, Table2 } from 'lucide-react';
import type { LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import { exportNodePng, exportReportPdf } from '../export/export';
import { Canvas } from './Canvas';
import { DataView } from './data/DataView';
import { createExportTracker, type ExportTracker } from './exportState';
import { FilterPane } from './FilterPane';
import { emptyInteractionState, reduceInteraction } from './interaction';
import type { InteractionState } from '../query/visualQuery';
import type { Page } from '../report/types';
import { outspaceColor, strProp } from './theme';
import { Banner, Button, Dialog, Menu, Spinner } from './kit';
import { AppHeader } from './shell/AppHeader';
import { PAGE_STAGE_ID, PageTabs, pageTabId } from './shell/PageTabs';
import { SidePane } from './shell/SidePane';
import { StatusBar } from './shell/StatusBar';
import { ViewRail } from './shell/ViewRail';

interface Props {
  project: LoadedProject;
  grouping: Grouping;
  /** Leaves this project for the open screen ("Open another"). */
  onHome?: () => void;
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
    <div aria-hidden="true" className="odx-export-stage" style={{ width: page.width, height: page.height }}>
      <Canvas project={project} page={page} state={state} dispatch={noop} grouping={grouping} tracker={tracker} canvasRef={canvas} />
    </div>
  );
}
const noop = () => {};

/** Below this width the Filters pane starts collapsed. */
const isNarrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(max-width: 899px)').matches;

const VIEWS = [
  { id: 'report', label: 'Report', icon: <ChartColumnBig size={20} aria-hidden="true" /> },
  { id: 'data', label: 'Data', icon: <Table2 size={20} aria-hidden="true" /> },
];

/**
 * The opened report in the app shell: header (export, theme, open another), view rail, the current page's canvas with
 * any load issues (shown, never blocking) above it and the page tabs below, the Filters pane, and the status bar.
 */
export function ReportView({ project, grouping, onHome }: Props) {
  const [view, setView] = useState<'report' | 'data'>(project.dataset ? 'data' : 'report');
  const [dataStatus, setDataStatus] = useState<string>();
  const focusTables = useRef(false);
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [state, dispatch] = useReducer(reduceInteraction, project.report, emptyInteractionState);
  const { pages } = project.report;
  const liveCanvas = useRef<HTMLDivElement>(null);
  const stageTracker = useMemo(createExportTracker, []);
  const [stagePage, setStagePage] = useState<Page>();
  const stageResolve = useRef<(el: HTMLElement) => void>();
  const [exporting, setExporting] = useState<'png' | 'pdf'>();
  const exportTrigger = useRef<HTMLButtonElement | null>(null);
  const wasExporting = useRef(false);
  // The Export trigger is disabled while exporting, which drops its focus to the body; give it back afterwards.
  useEffect(() => {
    const busyNow = exporting !== undefined;
    if (wasExporting.current && !busyNow) {
      const a = document.activeElement;
      if (!a || a === document.body) exportTrigger.current?.focus();
    }
    wasExporting.current = busyNow;
  }, [exporting]);
  /** The interaction state when the PDF started: the live UI cannot disturb the pages being rendered. */
  const [stageState, setStageState] = useState<InteractionState>();
  const abort = useRef<AbortController>();
  const [exportError, setExportError] = useState<string>();
  const [filtersOpen, setFiltersOpen] = useState(() => !isNarrow());
  const [issuesDismissed, setIssuesDismissed] = useState(false);
  const page = pages[current];
  const onData = view === 'data';
  // "Go to Data view" unmounts the button that had focus; hand it to the selected table.
  useEffect(() => {
    if (onData && focusTables.current) {
      focusTables.current = false;
      document.querySelector<HTMLElement>('.odx-tables__item[aria-current="true"]')?.focus();
    }
  }, [onData]);
  const selectView = (id: string) => setView(id === 'data' ? 'data' : 'report');
  const goToData = () => { focusTables.current = true; setView('data'); };
  const selectPage = (i: number) => {
    setCurrent(i);
    setSelected(undefined);
    dispatch({ type: 'page', name: pages[i].name });
  };

  const onStageReady = useRef((el: HTMLElement) => stageResolve.current?.(el)).current;
  const runExport = async (kind: 'png' | 'pdf', job: () => Promise<void>) => {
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

  const visual = page?.visuals.find((v) => v.name === selected);
  const visualTitle = visual && strProp(visual.vcObjects, 'title', 'text');
  const outspace = outspaceColor(project.report.theme);
  const busy = exporting !== undefined;
  const exportMenu = (
    <Menu
      align="end"
      items={[
        { label: 'This page as PNG', icon: <Image size={16} aria-hidden="true" />, onSelect: () => void exportPagePng() },
        { label: 'Report as PDF', icon: <FileText size={16} aria-hidden="true" />, onSelect: () => void exportPdf() },
      ]}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={(el) => { exportTrigger.current = el; if (typeof ref === 'function') ref(el); else if (ref) (ref as MutableRefObject<HTMLButtonElement | null>).current = el; }}
          type="button" className="odx-btn odx-btn--subtle" onClick={toggle}
          aria-haspopup="menu" aria-expanded={open} aria-busy={busy || undefined} disabled={busy || !page || onData}
          aria-label={busy ? 'Exporting' : 'Export'} title={onData ? 'Export is available in the Report view' : 'Export'}
        >
          {busy ? <Spinner size={14} label="Exporting" /> : <Download size={16} aria-hidden="true" />}
          <span className="odx-hide-narrow">{busy ? 'Exporting\u2026' : 'Export'}</span>
          <ChevronDown size={14} aria-hidden="true" className="odx-hide-narrow" />
        </button>
      )}
    />
  );
  const issueCount = `${project.issues.length} issue${project.issues.length === 1 ? '' : 's'} while loading`;

  return (
    <div className="report-view odx-shell">
      <AppHeader title="OpenData Explorer" subtitle={project.project.name} actions={exportMenu} onHome={onHome} />
      <div className="odx-shell__body">
        <ViewRail views={VIEWS} current={view} onSelect={selectView} />
        {/* The report's own wallpaper colour, if it defines one; otherwise the CSS gives --odx-bg. */}
        <main className="odx-shell__main" style={outspace ? { background: outspace } : undefined}>
          {exportError && (
            <div className="odx-shell__banner">
              <Banner tone="error" title="Export failed" onDismiss={() => setExportError(undefined)}>{exportError}</Banner>
            </div>
          )}
          {project.layoutOnlyReason !== undefined && (
            <div className="load-issues odx-shell__banner">
              <Banner tone="warning">{project.layoutOnlyReason}</Banner>
            </div>
          )}
          {project.layoutOnlyReason === undefined && (project.layoutOnly || project.issues.length > 0) && !issuesDismissed && !(onData && project.dataset) && (
            <div className="load-issues odx-shell__banner">
              <Banner tone="warning" title={issueCount} onDismiss={() => setIssuesDismissed(true)}>
                {project.layoutOnly && <p className="odx-shell__banner-text">No data could be loaded: the report shows its layout only.</p>}
                {project.issues.length > 0 && (
                  <details className="odx-issues" open={project.layoutOnly}>
                    <summary>Show details</summary>
                    <ul>
                      {project.issues.map((i, k) => <li key={k}><strong>{i.where}</strong>: {i.reason}</li>)}
                    </ul>
                  </details>
                )}
              </Banner>
            </div>
          )}
          {onData ? <DataView project={project} onStatus={setDataStatus} /> : (
            <>
              <div id={PAGE_STAGE_ID} className="odx-shell__stage" role={page ? 'tabpanel' : undefined} aria-labelledby={page ? pageTabId(current) : undefined}>
                {page
                  ? (
                    <Canvas
                      key={page.name} project={project} page={page} state={state} dispatch={dispatch} grouping={grouping}
                      selected={selected} onSelect={setSelected} menus canvasRef={liveCanvas}
                    />
                  )
                  : pages.length === 0 && project.dataset
                ? (
                  <div className="odx-empty">
                    <h2 className="odx-empty__title">No report yet</h2>
                    <p className="odx-empty__text">Your data is loaded. Building reports from it arrives in the next update; for now, explore it in the Data view.</p>
                    <Button variant="primary" onClick={goToData}>Go to Data view</Button>
                  </div>
                )
                : <p className="odx-shell__empty">This report has no pages.</p>}
              </div>
              {pages.length > 0 && <PageTabs pages={pages} current={current} onSelect={selectPage} />}
            </>
          )}
        </main>
        {page && !onData && (
          <SidePane title="Filters" open={filtersOpen} onToggle={() => setFiltersOpen((o) => !o)}>
            <FilterPane project={project} page={page} visual={visual} state={state} dispatch={dispatch} grouping={grouping} />
          </SidePane>
        )}
      </div>
      <StatusBar
        left={onData ? (dataStatus ?? '') : page ? `Page ${current + 1} of ${pages.length}` : 'No pages'}
        right={onData ? undefined : visualTitle}
      />
      <Dialog
        open={exporting === 'pdf'} title="Exporting PDF" onClose={noop} dismissible={false}
        actions={<Button onClick={() => abort.current?.abort()}>Cancel</Button>}
      >
        <div className="odx-row">
          <Spinner size={16} label="Exporting PDF" />
          <span>
            {stagePage ? `Rendering page ${pages.indexOf(stagePage) + 1} of ${pages.length}: ${stagePage.displayName}` : 'Preparing PDF\u2026'}
          </span>
        </div>
      </Dialog>
      {stagePage && (
        <ExportStage
          key={stagePage.name} project={project} page={stagePage} state={stageState ?? state} grouping={grouping}
          tracker={stageTracker} onReady={onStageReady}
        />
      )}
    </div>
  );
}
