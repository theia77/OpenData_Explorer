import { useEffect, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { ChartColumnBig, ChevronDown, Download, FilePlus2, FileText, House, Image, Table2 } from 'lucide-react';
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
import { Banner, Button, confirmDialog, Dialog, Menu, Spinner, THEME_ICONS, useThemeMode, type MenuItem, type ThemeMode } from './kit';
import { AppHeader } from './shell/AppHeader';
import { Ribbon, type RibbonTab } from './shell/Ribbon';
import { useImport } from './data/ImportFlow';
import { datasetProject, IMPORT_EXTENSIONS } from '../data/workspace';
import { PAGE_STAGE_ID, PageTabs, pageTabId } from './shell/PageTabs';
import { isNarrow } from './shell/narrow';
import { SidePane } from './shell/SidePane';
import { StatusBar } from './shell/StatusBar';
import { ViewRail } from './shell/ViewRail';

interface Props {
  project: LoadedProject;
  grouping: Grouping;
  /** Leaves this project for the start page (after confirming, for an imported dataset). */
  onHome?: () => void;
  /** Receives the project after the Data view shapes or extends an imported dataset (same engine). */
  onProjectChange?: (next: LoadedProject) => void;
}

const NO_PAGES: Page[] = [];

/** Add data always extends the open dataset, so the engine factory is never used. */
const noEngine = () => Promise.reject(new Error('There is no dataset to add to.'));
const THEMES: { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light' }, { mode: 'dark', label: 'Dark' }, { mode: 'system', label: 'System' },
];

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

const VIEWS = [
  { id: 'report', label: 'Report', icon: <ChartColumnBig size={20} aria-hidden="true" /> },
  { id: 'data', label: 'Data', icon: <Table2 size={20} aria-hidden="true" /> },
];

/**
 * The opened project in the app shell: header (Home, theme; export for a .pbip), the ribbon for an imported dataset,
 * view rail, the current page's canvas with any load issues (shown, never blocking) above it and the page tabs below,
 * the Filters pane, and the status bar.
 */
export function ReportView({ project, grouping, onHome, onProjectChange }: Props) {
  const [view, setView] = useState<'report' | 'data'>(project.dataset ? 'data' : 'report');
  const [dataStatus, setDataStatus] = useState<string>();
  const [handoff, setHandoff] = useState(false);
  const [current, setCurrent] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [state, dispatch] = useReducer(reduceInteraction, project.report, emptyInteractionState);
  // An imported dataset's built report with no visuals yet shows the "No report yet" state, not an empty canvas.
  const pages = project.dataset && project.report.pages.every((p) => p.visuals.length === 0) ? NO_PAGES : project.report.pages;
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
  const [themeMode, setThemeMode] = useThemeMode();
  const ds = project.dataset;
  // Add data (ribbon): the new table opens in the Data view, selected and focused.
  const imp = useImport(noEngine);
  const addPicker = useRef<HTMLInputElement>(null);
  const [reveal, setReveal] = useState<{ table: string; seq: number }>();
  const addData = async (files: File[]) => {
    if (!ds || files.length === 0) return;
    const result = await imp.run(files, ds);
    if (!result) return;
    onProjectChange?.(datasetProject(ds, project.project.name));
    setHandoff(false);
    setView('data');
    setReveal((r) => ({ table: result.added[0].name, seq: (r?.seq ?? 0) + 1 }));
  };
  const goHome = async () => {
    if (!onHome) return;
    if (ds) {
      const leave = await confirmDialog(
        'Your imported data and the changes you made to it are not saved. If you leave, they are gone.',
        { title: 'Leave this project?', confirmLabel: 'Leave', cancelLabel: 'Stay', danger: true },
      );
      if (!leave) return;
    }
    onHome();
  };
  const page = pages[current];
  const onData = view === 'data';
  // "Go to Data view" unmounts the button that had focus; the Data view takes it (`handoff`) when it mounts.
  const selectView = (id: string) => { setHandoff(false); setReveal(undefined); setView(id === 'data' ? 'data' : 'report'); };
  const goToData = () => { setHandoff(true); setReveal(undefined); setView('data'); };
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
  const exportItems: MenuItem[] = [
    { label: 'This page as PNG', icon: <Image size={16} aria-hidden="true" />, onSelect: () => void exportPagePng() },
    { label: 'Report as PDF', icon: <FileText size={16} aria-hidden="true" />, onSelect: () => void exportPdf() },
  ];
  const exportTitle = onData ? 'Export is available in the Report view' : !page ? 'Export needs a report page' : 'Export';
  const exportMenu = (
    <Menu
      align="end"
      items={exportItems}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={(el) => { exportTrigger.current = el; if (typeof ref === 'function') ref(el); else if (ref) (ref as MutableRefObject<HTMLButtonElement | null>).current = el; }}
          type="button" className="odx-btn odx-btn--subtle" onClick={toggle}
          aria-haspopup="menu" aria-expanded={open} aria-busy={busy || undefined} disabled={busy || !page || onData}
          aria-label={busy ? 'Exporting' : 'Export'} title={exportTitle}
        >
          {busy ? <Spinner size={14} label="Exporting" /> : <Download size={16} aria-hidden="true" />}
          <span className="odx-hide-narrow">{busy ? 'Exporting\u2026' : 'Export'}</span>
          <ChevronDown size={14} aria-hidden="true" className="odx-hide-narrow" />
        </button>
      )}
    />
  );
  const ribbon: RibbonTab[] = [
    {
      id: 'home', label: 'Home', groups: [
        {
          id: 'data', label: 'Data', commands: [{
            id: 'add-data', label: 'Add data', icon: <FilePlus2 size={20} aria-hidden="true" />,
            title: 'Add tables from Excel or CSV files', busy: imp.status !== '', busyLabel: 'Adding data',
            onSelect: () => addPicker.current?.click(),
          }],
        },
        {
          id: 'export', label: 'Export', commands: [{
            id: 'export', label: 'Export', icon: <Download size={20} aria-hidden="true" />, title: exportTitle, menu: exportItems,
            disabled: !page || onData, busy, busyLabel: 'Exporting', buttonRef: (el) => { exportTrigger.current = el; },
          }],
        },
        {
          id: 'project', label: 'Project', commands: [{
            id: 'start-page', label: 'Start page', icon: <House size={20} aria-hidden="true" />,
            title: 'Close this project and go back to the start page', onSelect: () => void goHome(),
          }],
        },
      ],
    },
    // Insert and Modeling are filled by the report builder; a tab with no commands is not shown.
    { id: 'insert', label: 'Insert', groups: [] },
    { id: 'modeling', label: 'Modeling', groups: [] },
    {
      id: 'view', label: 'View', groups: [{
        id: 'theme', label: 'Theme', commands: THEMES.map(({ mode, label }) => {
          const Icon = THEME_ICONS[mode];
          return {
            id: `theme-${mode}`, label, size: 'small' as const, icon: <Icon size={16} aria-hidden="true" />,
            title: mode === 'system' ? 'Follow the system theme' : `${label} theme`,
            pressed: themeMode === mode, onSelect: () => setThemeMode(mode),
          };
        }),
      }],
    },
  ];
  const issueCount = `${project.issues.length} issue${project.issues.length === 1 ? '' : 's'} while loading`;

  return (
    <div className="report-view odx-shell">
      <AppHeader
        title="OpenData Explorer" subtitle={project.project.name} badge={ds ? 'Not saved' : 'Read-only'}
        actions={ds ? undefined : exportMenu} onHome={onHome ? () => void goHome() : undefined}
      />
      {ds && (
        <>
          <Ribbon tabs={ribbon} />
          <input
            ref={addPicker} type="file" hidden multiple accept={IMPORT_EXTENSIONS.join(',')}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void addData(picked);
            }}
          />
        </>
      )}
      <div className="odx-shell__body">
        <ViewRail views={VIEWS} current={view} onSelect={selectView} />
        {/* The report's own wallpaper colour, if it defines one; otherwise the CSS gives --odx-bg. */}
        <main className="odx-shell__main" style={outspace ? { background: outspace } : undefined}>
          {imp.error && (
            <div className="odx-shell__banner">
              <Banner tone="error" title="Could not add data" onDismiss={imp.clearError}>{imp.error}</Banner>
            </div>
          )}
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
          {onData ? <DataView project={project} onStatus={setDataStatus} onChange={onProjectChange} focusOnMount={handoff} reveal={reveal} /> : (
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
                    <p className="odx-empty__text">Your data is loaded. Explore its tables and columns in the Data view.</p>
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
        left={imp.status ? `${imp.status}\u2026` : onData ? (dataStatus ?? '') : page ? `Page ${current + 1} of ${pages.length}` : 'No pages'}
        right={onData ? undefined : visualTitle}
      />
      {imp.dialog}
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
