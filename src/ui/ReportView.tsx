import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { designTab, ThemeDialog, type ThemePart } from './view/designTab';
import { helpTab, optimizeTab } from './view/moreTabs';
import { PerformancePane } from './view/PerformancePane';
import { actionOf, addElement, elementText, SHAPE_LABELS, SHAPES, waitsToApply, type ElementAction, type NewElement } from '../builder/elements';
import { isElement, labelOfType } from '../builder/roles';
import { isSlicer } from '../builder/roles';
import { slicerKey, slicerOfKey } from '../query/slicer';
import { addBookmark, picksOf, showAsBookmarked, updateBookmark } from '../builder/bookmarks';
import { arrangeMobile, hasMobile, mobilePage, placeMobile, removeMobile } from '../builder/mobile';
import { BookmarksPane } from './view/BookmarksPane';
import { SyncPane } from './view/SyncPane';
import { MobilePane } from './view/MobilePane';
import { FormulaDialog, type FormulaTarget } from './builder/FormulaDialog';
import { addFormulaTable } from '../data/newTable';
import { openInBrowser } from '../app/native';
import { PICTURE_ACCEPT, readPicture, startSize } from './builder/readPicture';
import { describeAction, ElementActionContext } from './visuals/Element';
import { duplicatePage, paintFormat, pasteVisual } from '../builder/clipboard';
import { importTheme, themeFile } from '../builder/themeFile';
import { QuickMeasureDialog } from './builder/QuickMeasureDialog';
import { EnterDataDialog } from './data/EnterDataDialog';
import { UpdateDataDialog } from './data/UpdateDataDialog';
import { CommandSearch, commandsOf } from './shell/CommandSearch';
import { ShortcutsDialog } from './shell/ShortcutsDialog';
import { QueryRunContext } from './visuals/useVisualData';
import { ApplySlicers, FileCode, Formats, SimpleMode, Bookmark as BookmarkIcon, ButtonIcon, ColumnAdd, DateMark, Link, RotateCcw, UpdateData, Shapes, ClipboardPaste, Cut, EnterData, FormatPainter, QuickMeasure, Transform, CalendarClock, CalendarDays, CircleHelp,
  ChartColumnBig, Copy, Download, FilePlus2, FileSpreadsheet, FileText, House, Table, Image, LayoutGrid, Plus, Redo2, SquareFunction,
  BetweenHorizontalEnd, CloudUpload, History, ListTree, Share2, Merge, MessageSquare, Network, Save, SquareTerminal, Table2, Trash2, Type, Undo2, Paintbrush,
} from './icons';
import {
  addField, addFilter, addPage, addVisual, autoTitle, BuilderError, changeType, deletePage, DEFAULT_SIZE, duplicateVisual, findVisual,
  isBuilderType, moveOrder, moveResize, removeField, removeFilter, replaceField, removeVisual, renamePage, setFilterCondition, setHidden, suggestRole, titleState, VISUAL_TYPES,
  visualTypeForField, type BuilderVisualType, type Rect,
} from '../builder/report';
import { addMeasure, removeMeasure, updateMeasure } from '../data/measures';
import { saveOdx, savedSignature, type SavedView } from '../data/odx';
import { askBeforeClosing, isNative, pickerTypes } from '../app/native';
import { work } from '../engine/leaving';
import { useRecovery } from './useRecovery';
import { pickSaveTarget } from '../app/saveFile';
import type { Engine } from '../engine/engine';
import { OthersHere } from './account/OthersHere';
import { ShareDialog } from './account/ShareDialog';
import { HistoryDialog } from './account/HistoryDialog';
import { useCloudReport } from './account/useCloudReport';
import { useComments } from './account/useComments';
import { CommentsPane } from './account/CommentsPane';
import { openCount, type CommentPlace } from '../sync/comments';
import type { Measure } from '../model/types';
import type { Bookmark, FieldRef, Report, Visual } from '../report/types';
import { suggestPage } from '../builder/suggest';
import { flushSync } from 'react-dom';
import { applyPlan } from '../ai/plan';
import { preparePlan } from '../ai/prepare';
import { AskDialog } from './ai/AskDialog';
import { TEMPLATES, type TemplateId } from '../builder/templates';
import { columnStats } from '../data/stats';
import { writeChanges } from '../app/pbipWrite';
import { diskChanges, isGrouped, moveLayout } from '../project/pbipSave';
import { EmptyCanvas, showsGhost, Toast, VisualGhost } from './builder/canvasParts';
import { DataPane, type FilterTarget } from './builder/DataPane';
import type { FieldDrag } from './builder/fieldDrag';
import { VISUAL_ICONS } from './builder/icons';
import { TemplateDialog } from './builder/TemplateDialog';
import { ExplainDialog } from './builder/ExplainDialog';
import { findMeasure } from '../model/load';
import { MeasureDialog } from './builder/MeasureDialog';
import { ColumnFormatDialog, DefaultFormatsDialog, groupingOf } from './builder/FormatsDialog';
import { deviceCurrency } from '../data/formats';
import { SIMPLE_VISUALS, simplify } from './view/simple';
import { useReportEditor } from './builder/useReportEditor';
import { VisualizationsPane, type DateChoices } from './builder/VisualizationsPane';
import { columnForGrain, dateGrainOf } from '../data/dateParts';
import { DateTableDialog, MarkDateDialog, TimeComparisonDialog } from './model/DateDialogs';
import { applyStep, datasetModel } from '../data/dataset';
import type { CanvasEditing } from './Canvas';
import { messageOf, type LoadedProject } from '../app/loadProject';
import type { Grouping } from '../format/format';
import { downloadBlob, exportData, exportNodePng, exportReportHtml, exportReportPdf } from '../export/export';
import { Canvas } from './Canvas';
import { DataView } from './data/DataView';
import { visualFileName } from './VisualMenu';
import { createExportTracker, createTimedTracker, type ExportTracker } from './exportState';
import { FilterPane } from './FilterPane';
import { emptyInteractionState, reduceInteraction, type InteractionAction } from './interaction';
import type { InteractionState } from '../query/visualQuery';
import type { Page } from '../report/types';
import { outspaceColor, strProp } from './theme';
import { Banner, Button, confirmDialog, Dialog, IconButton, Spinner, type MenuItem } from './kit';
import { AppHeader } from './shell/AppHeader';
import { UpdateNotice } from './shell/AppUpdate';
import { Ribbon, type RibbonTab } from './shell/Ribbon';
import { useImport } from './data/ImportFlow';
import { datasetProject, IMPORT_EXTENSIONS } from '../data/workspace';
import { PAGE_STAGE_ID, PageTabs, pageTabId } from './shell/PageTabs';
import { isNarrow, isPhone } from './shell/narrow';
import { SidePane } from './shell/SidePane';
import { useBackButton } from './shell/useBackButton';
import { StatusBar } from './shell/StatusBar';
import { ViewRail } from './shell/ViewRail';
import { AppendDialog } from './queries/AppendDialog';
import { MergeDialog } from './queries/MergeDialog';
import { initialSql, SqlView, type SqlState } from './sql/SqlView';
import { ModelView } from './model/ModelView';
import { ZoomControl } from './shell/ZoomControl';
import { useViewPrefs, type PageView } from './view/prefs';
import { SelectionPane } from './view/SelectionPane';
import { viewTab } from './view/viewTab';

interface Props {
  project: LoadedProject;
  grouping: Grouping;
  /** Leaves this project for the start page (after confirming, for an imported dataset). */
  onHome?: () => void;
  /** Receives the project after the Data view shapes or extends an imported dataset (same engine). */
  onProjectChange?: (next: LoadedProject) => void;
  /** Replaces the open report with a newer copy from the account (a new engine, so everything starts afresh). */
  onReload?: (next: LoadedProject) => void;
  createEngine?: () => Promise<Engine>;
}

/** Add data always extends the open dataset, so the engine factory is never used. */
const noEngine = () => Promise.reject(new Error('There is no dataset to add to.'));
const typeLabel = labelOfType;
const sameField = (a: FieldRef, b: FieldRef) => a.table.toLowerCase() === b.table.toLowerCase()
  && a.name.toLowerCase() === b.name.toLowerCase() && (a.kind === 'measure') === (b.kind === 'measure');

/** The report without any use of the field in the visual (unchecking it in the Data pane). */
function withoutField(r: Report, visual: Visual, f: FieldRef): Report {
  let out = r;
  for (const [role, ps] of Object.entries(visual.roles)) {
    for (let i = ps.length - 1; i >= 0; i--) if (sameField(ps[i].field, f)) out = removeField(out, visual.name, role, i);
  }
  return out;
}

/** Whether a key press belongs to a text field (so app shortcuts leave it alone). */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA'
  || t.tagName === 'SELECT' || (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range', 'color'].includes(t.type)));

/** Below this width the Filters pane of a built report starts collapsed, leaving room for the canvas. */
const roomForFilters = () => typeof window === 'undefined' || typeof window.matchMedia !== 'function'
  || !window.matchMedia('(max-width: 1599px)').matches;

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
      <Canvas
        project={project} page={page} state={state} dispatch={noop} grouping={grouping} tracker={tracker} canvasRef={canvas}
        renderEmpty={project.dataset ? (v) => (showsGhost(v, false) ? <VisualGhost visual={v} editing={false} /> : undefined) : undefined}
      />
    </div>
  );
}
const noop = () => {};

/** The interaction state a project starts with: the report's own, then what a saved file recorded. */
function startState(project: LoadedProject): InteractionState {
  const state = emptyInteractionState(project.report);
  if (!project.saved) return state;
  return {
    ...state,
    slicers: new Map([...state.slicers, ...project.saved.slicers]),
    filterOverrides: new Map(project.saved.filters),
  };
}
const viewOf = (s: InteractionState): SavedView => ({ slicers: [...s.slicers], filters: [...s.filterOverrides] });

const VIEWS = [
  { id: 'report', label: 'Report', icon: <ChartColumnBig size={20} aria-hidden="true" /> },
  { id: 'data', label: 'Data', icon: <Table2 size={20} aria-hidden="true" /> },
  { id: 'model', label: 'Model', icon: <Network size={20} aria-hidden="true" /> },
];
/** Imported datasets also have the SQL view. */
const DATASET_VIEWS = [...VIEWS, { id: 'sql', label: 'SQL', icon: <SquareTerminal size={20} aria-hidden="true" /> }];
type ViewId = 'report' | 'data' | 'model' | 'sql';

const hiddenNow = (v: Visual) => (v.raw as { isHidden?: boolean } | null)?.isHidden === true;

const confirmLeave = () => confirmDialog(
  'Your data and the changes you made to it are not saved. If you leave, they are gone.',
  { title: 'Leave this project?', confirmLabel: 'Leave', cancelLabel: 'Stay', danger: true },
);

/** The visuals the Insert tab keeps in a menu. */
const MORE_VISUALS: { section: string; types: BuilderVisualType[] }[] = [
  { section: 'Charts', types: ['stackedAreaChart', 'hundredPercentStackedAreaChart', 'ribbonChart', 'waterfallChart', 'funnel', 'treemap', 'gauge'] },
  { section: 'Cards', types: ['cardVisual', 'multiRowCard'] },
  { section: 'Slicers', types: ['advancedSlicerVisual', 'listSlicer', 'textSlicer'] },
  { section: 'Analysis', types: ['keyDriversVisual', 'decompositionTreeVisual', 'aiNarratives'] },
];

/**
 * The opened project in the app shell: header (Home, theme; export for a .pbip), the ribbon for an imported dataset,
 * view rail, the current page's canvas with any load issues (shown, never blocking) above it and the page tabs below,
 * the Filters pane, and the status bar.
 */
export function ReportView({ project, grouping: deviceGrouping, onHome, onProjectChange, onReload, createEngine }: Props) {
  const [view, setView] = useState<ViewId>(project.resume?.view ?? 'report');
  const [sql, setSql] = useState<SqlState>(() => initialSql(project));
  const [queryDialog, setQueryDialog] = useState<'merge' | 'append'>();
  const [themePart, setThemePart] = useState<ThemePart>();
  const themeInput = useRef<HTMLInputElement>(null);
  const [enterOpen, setEnterOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** The Optimize tab: for this session only, never saved. */
  const [queries, setQueries] = useState({ paused: false, refresh: 0 });
  const refreshVisuals = () => setQueries((q) => ({ ...q, refresh: q.refresh + 1 }));
  const liveTracker = useMemo(() => createTimedTracker(), []);
  const [performancePane, setPerformancePane] = useState<'off' | 'open' | 'collapsed'>('off');
  /** Asks the Model view to open New relationship (the ribbon's command); a new number asks again. */
  const [relationshipRequest, setRelationshipRequest] = useState(0);
  const [dataStatus, setDataStatus] = useState<string>();
  const [handoff, setHandoff] = useState(false);
  const [current, setCurrent] = useState(() => Math.max(0, project.report.pages.findIndex((p) => p.name === project.resume?.page)));
  const [selected, setSelected] = useState<string>();
  const [state, dispatch] = useReducer(reduceInteraction, project, startState);
  const pages = project.report.pages;
  const liveCanvas = useRef<HTMLDivElement>(null);
  const stageTracker = useMemo(createExportTracker, []);
  const [stagePage, setStagePage] = useState<Page>();
  const stageResolve = useRef<(el: HTMLElement) => void>();
  const [exporting, setExporting] = useState<'png' | 'pdf' | 'html' | 'data'>();
  /** The interaction state when the PDF started: the live UI cannot disturb the pages being rendered. */
  const [stageState, setStageState] = useState<InteractionState>();
  const abort = useRef<AbortController>();
  const [exportError, setExportError] = useState<string>();
  const [filtersOpen, setFiltersOpen] = useState(() => project.resume?.filtersOpen ?? (!isNarrow() && (!project.dataset || roomForFilters())));
  /** On a phone the ribbon starts folded, whatever was chosen on a larger screen; undefined follows that choice. */
  const [phoneRibbon, setPhoneRibbon] = useState(() => (isPhone() ? true : undefined));
  const [vizOpen, setVizOpen] = useState(() => project.resume?.vizOpen ?? !isNarrow());
  const [vizTab, setVizTab] = useState<'build' | 'format'>('build');
  const [dataOpen, setDataOpen] = useState(() => project.resume?.dataOpen ?? !isNarrow());
  const [issuesDismissed, setIssuesDismissed] = useState(false);
  const [viewPrefs, setViewPrefs] = useViewPrefs();
  /** A size chosen with the zoom control; undefined while the page view decides. */
  const [zoom, setZoom] = useState(project.resume?.zoom);
  const [scale, setScale] = useState(1);
  const [selectionPane, setSelectionPane] = useState<'off' | 'open' | 'collapsed'>('off');
  const [bookmarksPane, setBookmarksPane] = useState<'off' | 'open' | 'collapsed'>('off');
  const [syncPane, setSyncPane] = useState<'off' | 'open' | 'collapsed'>('off');
  const [commentsPane, setCommentsPane] = useState<'off' | 'open' | 'collapsed'>(project.resume?.commentsOpen ? 'open' : 'off');
  const [mobilePaneOpen, setMobilePaneOpen] = useState(true);
  /** The phone layout, when chosen; undefined: only on a phone, for a page that has one. */
  const [mobileChosen, setMobileChosen] = useState<boolean>();
  const setPageView = (pageView: PageView) => { setZoom(undefined); setViewPrefs({ pageView }); };
  const ds = project.dataset;
  const grouping = groupingOf(project.report.formats, deviceGrouping);
  const [formatsOpen, setFormatsOpen] = useState(false);
  const [columnFormat, setColumnFormat] = useState<{ table: string; column: string }>();
  const simple = viewPrefs.simple && ds !== undefined;
  /** Simple mode hides tools, so what they had switched on is switched off with them. */
  const toggleSimple = () => {
    if (simple) { setViewPrefs({ simple: false }); return; }
    setViewPrefs({ simple: true, lock: false, snap: false });
    setQueries((q) => ({ ...q, paused: false }));
    setSelectionPane('off'); setBookmarksPane('off'); setSyncPane('off'); setPerformancePane('off');
    if (!isPhone()) setMobileChosen(undefined);
    if (view === 'model' || view === 'sql') setView('report');
  };
  const [updateOpen, setUpdateOpen] = useState(false);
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
  // Saving: the report is "Saved" while saving again would write the same thing.
  const [savedAs, setSavedAs] = useState(() => (ds && project.saved && !project.recovered ? savedSignature(ds, viewOf(startState(project))) : undefined));
  const unsaved = ds !== undefined && savedSignature(ds, viewOf(state)) !== savedAs;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  // A .pbip project's layout: what saving would write into its folder.
  const folder = project.folder;
  const [savedTick, setSavedTick] = useState(0);
  const folderChanges = useMemo(
    () => (folder ? diskChanges(folder.original, folder.disk, folder.reportDir, folder.opened, project.report) : []),
    [folder, project.report, savedTick],
  );
  const folderUnsaved = folderChanges.length > 0;
  const stateNow = useRef(state);
  stateNow.current = state;
  const savingNow = useRef(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const signature = ds && savedSignature(ds, viewOf(state));
  /** Drops the recovery copy, when the work is left behind on purpose. */
  const forget = useRef(async () => {});
  const cloud = useCloudReport({
    project, ds, viewNow: () => viewOf(stateNow.current), signature, unsaved, saving, savingNow, setSaving, setSaveError,
    setSavedAs, createEngine,
    onReload: onReload && ((next) => { void forget.current(); onReload(next); }),
    // Not over a query being written, an import or an export.
    resume: () => (view === 'sql' || exporting || imp.status !== '' ? undefined : { page: pages[current]?.name, view, filtersOpen, vizOpen, dataOpen, commentsOpen: commentsPane === 'open', zoom }),
  });
  /** Said for a moment after a newer version came in by itself. */
  const [updated, setUpdated] = useState(project.resume !== undefined);
  useEffect(() => {
    if (!updated) return undefined;
    const timer = setTimeout(() => setUpdated(false), 6000);
    return () => clearTimeout(timer);
  }, [updated]);
  const { account, link, writable: linked } = cloud;
  const comments = useComments(cloud);
  const commentsOpen = openCount(comments?.comments ?? []);
  forget.current = useRecovery({
    ds, name: link?.name ?? project.project.name, cloud: link, viewNow: () => viewOf(stateNow.current), signature, unsaved,
    from: project.recovered, warn: (message) => say('error', message),
  });
  const saveFile = async () => {
    if (!ds || savingNow.current) return;
    savingNow.current = true;
    setSaveError(undefined);
    try {
      const target = await pickSaveTarget(`${fileSafe(project.project.name)}.odx`); // first, while the click still counts
      setSaving(true);
      const view = viewOf(stateNow.current);
      const signature = savedSignature(ds, view);
      await target.write(await saveOdx(ds, view));
      // A file on this computer does not bring the account copy up to date.
      if (!linked) setSavedAs(signature);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setSaveError(messageOf(e));
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  };
  const saveToAccount = () => cloud.save('ask');
  const save = linked ? saveToAccount : saveFile;
  const viewOnly = cloud.watched && link?.role === 'viewer';
  const canShare = linked && link?.role === undefined;
  const saveFolder = async () => {
    if (!folder || savingNow.current) return;
    const changes = diskChanges(folder.original, folder.disk, folder.reportDir, folder.opened, folder.report);
    if (changes.length === 0) return;
    savingNow.current = true;
    setSaveError(undefined);
    try {
      const n = changes.length;
      const ok = await confirmDialog(
        `Close this project in Power BI Desktop first, or it will overwrite these changes. ${n} file${n === 1 ? '' : 's'} will change. The originals are copied into the .opendata-backup folder inside your project.`,
        { title: 'Save into the project folder?', confirmLabel: 'Save' },
      );
      if (!ok) return;
      setSaving(true);
      await writeChanges(folder.handle, changes, new Date().toISOString().replace(/[:.]/g, '-'));
      for (const c of changes) {
        if (c.after === null) folder.disk.delete(c.path);
        else folder.disk.set(c.path, c.after);
      }
      setSavedTick((t) => t + 1);
    } catch (e) {
      setSaveError(messageOf(e));
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = folder ? saveFolder : save;
  const canSave = ds !== undefined || folder !== undefined;
  useEffect(() => {
    if (!canSave) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault(); // never the browser's "save page"
      if (!document.querySelector('[role="dialog"]')) void saveRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [canSave]);
  // Unsaved work lives only in this tab: a refresh, Back or closing the tab asks first, as Home does. The guard goes
  // when the view does (leaving through Home unmounts it).
  const losable = unsaved || folderUnsaved;
  useEffect(() => {
    work.unsaved = losable;
    return () => { work.unsaved = false; };
  }, [losable]);
  useEffect(() => {
    if (!losable) return undefined;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    const stopAsking = isNative() ? askBeforeClosing(async () => {
      if (!(await confirmLeave())) return false;
      await Promise.race([forget.current(), new Promise((ok) => { setTimeout(ok, 3000); })]);
      return true;
    }) : undefined;
    return () => {
      window.removeEventListener('beforeunload', ask);
      stopAsking?.();
    };
  }, [losable]);
  const goHome = async () => {
    if (!onHome) return;
    if (losable && !(await confirmLeave())) return;
    void forget.current();
    onHome();
  };
  useBackButton(onHome && goHome);
  const pageIndex = Math.max(0, Math.min(current, pages.length - 1));
  const page = pages[pageIndex];
  const onData = view === 'data';
  const onSql = view === 'sql';
  const onModel = view === 'model';
  /** Away from the Report view (Data or SQL): report editing, export and the report panes are off. */
  const [explaining, setExplaining] = useState<{ measure: Measure; visual?: Visual }>();
  /** The measures a visual shows, each once. */
  const explainable = (v: Visual): Measure[] => [...new Set(Object.values(v.roles).flat().flatMap((p) => {
    const m = p.field.kind === 'measure' ? findMeasure(project.model, p.field.name, p.field.table) : undefined;
    return m ? [m] : [];
  }))];
  const offReport = view !== 'report';
  // "Go to Data view" unmounts the button that had focus; the Data view takes it (`handoff`) when it mounts.
  const selectView = (id: string) => {
    setHandoff(false);
    setReveal(undefined);
    setView(id === 'data' ? 'data' : id === 'model' ? 'model' : id === 'sql' && ds ? 'sql' : 'report');
  };
  /** A table made by Merge, Append or Enter data opens in the Data view, selected. */
  const showNewTable = (table: string) => {
    if (!ds) return;
    setQueryDialog(undefined);
    setEnterOpen(false);
    onProjectChange?.(datasetProject(ds, project.project.name));
    setHandoff(false);
    setView('data');
    setReveal((r) => ({ table, seq: (r?.seq ?? 0) + 1 }));
  };
  /** The pages looked at before this one, for a Back button. */
  const trail = useRef<string[]>([]);
  const selectPage = (i: number, list: Page[] = pages, back = false) => {
    if (!back && page && list[i] && list[i].name !== page.name) trail.current = [...trail.current.slice(-49), page.name];
    setCurrent(i);
    setSelected(undefined);
    if (list[i]) dispatch({ type: 'page', name: list[i].name });
  };

  const onStageReady = useRef((el: HTMLElement) => stageResolve.current?.(el)).current;
  const runExport = async (kind: 'png' | 'pdf' | 'html' | 'data', job: () => Promise<void>) => {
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
  /** The selected visual's rows, as its own menu writes them. */
  const exportSelected = (kind: 'xlsx' | 'csv') => runExport('data', async () => {
    const v = page.visuals.find((x) => x.name === selected);
    const drawn = v && liveCanvas.current?.querySelector(`[data-visual="${CSS.escape(v.name)}"]`);
    const data = drawn && !drawn.querySelector('.visual-placeholder') ? liveTracker.get(v.name)?.csv : undefined;
    if (!v || !data) throw new Error('The selected visual has no data to export.');
    await exportData(kind, data.columns, data.rows, visualFileName(page, v));
  });
  const exportPages = (kind: 'pdf' | 'html') => {
    const ac = new AbortController();
    abort.current = ac;
    setStageState(state);
    const render = (name: string) => new Promise<HTMLElement>((resolve) => {
      stageResolve.current = resolve;
      setStagePage(pages.find((p) => p.name === name));
    });
    return runExport(kind, () => (kind === 'pdf' ? exportReportPdf(render, pages, `${reportName}.pdf`, ac.signal)
      : exportReportHtml(render, pages, project.project.name, (p) => p.visuals.filter((v) => !hiddenNow(v)).map(describe), `${reportName}.html`, ac.signal)));
  };
  const exportPdf = () => exportPages('pdf');
  const exportHtml = () => exportPages('html');

  const visual = page?.visuals.find((v) => v.name === selected && !hiddenNow(v));
  const visualTitle = visual && strProp(visual.vcObjects, 'title', 'text');
  const outspace = outspaceColor(project.report.theme);
  const busy = exporting !== undefined;

  // ------------------------------------------------------------------------------------------------------------
  // The report builder (imported datasets)
  const editor = useReportEditor(project, onProjectChange, state, dispatch);
  const { run, edit } = editor;
  const model = project.model;
  const phone = isPhone();
  const mobile = ds !== undefined && page !== undefined && (phone ? mobileChosen !== false && hasMobile(page) : mobileChosen === true);
  /** Building the wide page; the phone layout is only arranged, on a computer. */
  const editable = ds !== undefined && !offReport && page !== undefined && !mobile;
  const mobileEditable = mobile && !offReport && !phone;
  const shown = useMemo(() => (mobile && page ? mobilePage(page, mobileEditable) : page), [mobile, mobileEditable, page]);
  const waits = waitsToApply(shown);
  useEffect(() => { dispatch({ type: 'sync', report: project.report }); }, [project.report]);
  const drafting = state.draft !== undefined;
  useEffect(() => { if (drafting && !waits) dispatch({ type: 'dropDraft' }); }, [drafting, waits]);
  /** What the visuals of the page send: with an Apply button on it, a slicer's picks wait. */
  const onPageAction = useCallback((a: InteractionAction) => dispatch(
    waits && (a.type === 'slicer' || (a.type === 'filter' && slicerOfKey(a.name) !== undefined)) ? { type: 'draft', of: a } : a,
  ), [waits]);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; message: string }>();
  const say = useCallback((tone: 'error' | 'success', message: string) => { editor.clearError(); setNotice({ tone, message }); }, [editor]);
  const dismissNotice = useCallback(() => { setNotice(undefined); editor.clearError(); }, [editor]);
  const toast = editor.error !== undefined ? { tone: 'error' as const, message: editor.error } : notice;
  useEffect(() => { if (editor.error !== undefined) setNotice(undefined); }, [editor.error]);
  /** A visual to focus once it is on the canvas (after adding or duplicating it). */
  const focusNext = useRef<string>();
  useEffect(() => {
    const name = focusNext.current;
    if (!name) return;
    focusNext.current = undefined;
    Array.from(document.querySelectorAll<HTMLElement>('.odx-shell__stage [data-visual]')).find((el) => el.dataset.visual === name)?.focus();
  });

  const selectVisual = (name: string | undefined, focus = false) => {
    setSelected(name);
    if (name && focus) focusNext.current = name;
  };
  /** Adds an empty visual of the type (at a point, if given) and selects it. */
  const addOfType = (type: BuilderVisualType, at?: Partial<Rect>) => {
    if (!page) return undefined;
    setMobileChosen(false);
    const name = run((r) => {
      const out = addVisual(r, page.name, type, at);
      return { report: out.report, value: out.visual };
    });
    if (name) selectVisual(name, true);
    return name;
  };
  /** A shape, picture or button from the ribbon, which works from the other views too. */
  const insertElement = (e: NewElement) => {
    if (!page) return;
    setView('report');
    setMobileChosen(false);
    // One Apply button is enough for a page.
    const there = e.action?.type === 'applySlicers' && page.visuals.find((v) => actionOf(v)?.type === 'applySlicers' && !hiddenNow(v));
    if (there) {
      selectVisual(there.name, true);
      say('success', 'This page already has an Apply all slicers button.');
      return;
    }
    const name = run((r) => {
      const out = addElement(r, page.name, e);
      return { report: out.report, value: out.visual };
    });
    if (name) selectVisual(name, true);
  };
  const slicerButton = (type: 'applySlicers' | 'clearSlicers') => insertElement({
    type: 'actionButton', settings: [['general.text', type === 'applySlicers' ? 'Apply all slicers' : 'Clear all slicers']], action: { type },
  });
  /** Brings back what a bookmark keeps: which visuals show, what is picked, the page. */
  const showBookmark = (b: Bookmark) => {
    const at = pages.findIndex((p) => p.name === b.state.page);
    if (b.display) {
      const next = showAsBookmarked(project.report, b);
      if (JSON.stringify(next) !== JSON.stringify(project.report) && !edit(() => next)) return;
    }
    if (b.currentPage && at < 0) say('error', `The page of ${b.displayName} was deleted.`);
    if (b.currentPage && at >= 0 && at !== pageIndex) selectPage(at);
    if (b.data) dispatch({ type: 'restore', ...picksOf(project.report, b) });
    setSelected(undefined);
  };
  const pictureInput = useRef<HTMLInputElement>(null);
  const insertPicture = async (file: File) => {
    try {
      const picture = await readPicture(file);
      insertElement({ type: 'image', size: startSize(picture), picture: picture.url });
    } catch (e) {
      say('error', messageOf(e));
    }
  };
  const runAction = (a: ElementAction) => {
    switch (a.type) {
      case 'page': {
        const i = pages.findIndex((p) => p.name === a.page);
        if (i >= 0) selectPage(i);
        else say('error', 'The page this goes to was deleted.');
        break;
      }
      case 'back': {
        let i = -1;
        while (i < 0 && trail.current.length > 0) {
          const name = trail.current.pop();
          i = pages.findIndex((p) => p.name === name && p.name !== page?.name);
        }
        if (i >= 0) selectPage(i, pages, true);
        else say('error', 'There is no page to go back to yet.');
        break;
      }
      case 'web':
        if (!a.url) say('error', 'No web address is written for this yet.');
        else if (isNative()) void openInBrowser(a.url).catch((e) => say('error', `Could not open ${a.url}: ${messageOf(e)}`));
        else window.open(a.url, '_blank', 'noopener,noreferrer');
        break;
      case 'applySlicers':
        dispatch({ type: 'applyDraft' });
        break;
      case 'bookmark': {
        const b = project.report.bookmarks?.find((x) => x.name === a.bookmark);
        if (b) showBookmark(b);
        else say('error', 'The bookmark this shows was deleted.');
        break;
      }
      case 'clearSlicers':
        dispatch({ type: 'dropDraft' });
        for (const v of page?.visuals ?? []) {
          if (!isSlicer(v.type)) continue;
          dispatch({ type: 'slicer', visual: v.name, values: [] });
          dispatch({ type: 'filter', name: slicerKey(v.name), condition: null });
        }
        break;
    }
  };
  /** Fills an empty page with visuals chosen from the first table's columns (one undo removes them). */
  const suggestCharts = async () => {
    const table = model.tables[0];
    if (!ds || !page || !table) return;
    try {
      const grouping = table.columns.filter((c) => c.dataType === 'string' || c.dataType === 'dateTime').map((c) => c.name);
      const stats = await columnStats(ds.engine, table.name, grouping);
      edit((r) => suggestPage(r, page.name, model, table.name, stats));
    } catch (e) {
      say('error', `Couldn't suggest charts: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  /** Puts the AI's visuals on the report (one undo removes them all) and shows the page they are on. */
  const addPlan = async (asked: unknown) => {
    const { plan, skipped, added } = await preparePlan(ds!, asked);
    // The new month and year columns are drawn first, so that the edit below starts from the model that has them.
    if (added) flushSync(() => onProjectChange?.(datasetProject(ds!, project.project.name)));
    const made = run((r) => {
      const out = applyPlan(r, page!.name, datasetModel(ds!), plan);
      return { report: out.report, value: out };
    });
    if (!made) return { added: 0, skipped };
    setView('report');
    const list = ds!.report.pages;
    const i = list.findIndex((p) => p.name === made.page);
    if (made.visuals.length > 0 && i >= 0) selectPage(i, list);
    return { added: made.visuals.length, skipped: [...skipped, ...made.skipped], notDone: made.notDone };
  };
  const [templateId, setTemplateId] = useState<TemplateId>();
  const builderVisual = visual && isBuilderType(visual.type) ? visual : undefined;
  const pickType = (type: BuilderVisualType) => {
    if (builderVisual && !isElement(builderVisual.type)) edit((r) => changeType(r, builderVisual.name, type));
    else addOfType(type);
  };
  /** Adds a field to a visual's sensible well, or says why it can't go there. */
  const addToVisual = (r: Report, v: string, f: FieldRef): Report => {
    const target = findVisual(r, v)?.visual;
    if (!target) return r;
    const role = suggestRole(target, f, model);
    if (!role) throw new BuilderError(`A ${typeLabel(target.type).toLowerCase()} has no well that takes ${f.name}`);
    return addField(r, v, role, f, model);
  };
  /** A new visual for the field (a column chart for numbers, else a table), at a point if given. */
  const newVisualWith = (f: FieldRef, at?: { x: number; y: number }) => {
    if (!page) return;
    const type = visualTypeForField(model, f);
    const size = DEFAULT_SIZE[type];
    const name = run((r) => {
      const out = addVisual(r, page.name, type, at ? { x: at.x - size.width / 2, y: at.y - size.height / 2 } : undefined);
      return { report: addToVisual(out.report, out.visual, f), value: out.visual };
    });
    if (name) selectVisual(name);
  };
  const toggleField = (f: FieldRef, checked: boolean) => {
    if (!checked) {
      if (builderVisual) edit((r) => withoutField(r, builderVisual, f));
      return;
    }
    if (builderVisual) edit((r) => addToVisual(r, builderVisual.name, f));
    else newVisualWith(f);
  };
  const addToRole = (f: FieldRef, role: string) => {
    if (builderVisual) edit((r) => addField(r, builderVisual.name, role, f, model));
  };
  const dropOnWell = (drag: FieldDrag, role: string) => {
    if (!builderVisual) return;
    const v = builderVisual.name;
    const from = drag.from;
    if (from && from.visual === v) {
      if (from.role === role) return;
      edit((r) => addField(removeField(r, v, from.role, from.index), v, role, drag.field, model));
    } else edit((r) => addField(r, v, role, drag.field, model));
  };
  const addFilterOn = (f: FieldRef, target: FilterTarget) => {
    if (!page) return;
    const scope = target === 'report' ? 'report' as const : target === 'page' ? { page: page.name } : builderVisual ? { visual: builderVisual.name } : undefined;
    if (!scope) return;
    if (run((r) => {
      const out = addFilter(r, scope, f, model);
      return { report: out.report, value: true };
    })) setFiltersOpen(true);
  };
  const describe = (v: Visual) => {
    const title = isElement(v.type) ? elementText(v) : titleState(v).text || autoTitle(v);
    return title ? `${typeLabel(v.type)}: ${title}` : typeLabel(v.type);
  };
  /** Where a comment made now would go: the selected visual, or the page. */
  const commentTarget: CommentPlace | undefined = page && (visual
    ? { page: page.name, visual: visual.name, about: describe(visual).slice(0, 200) } : { page: page.name, about: page.displayName.slice(0, 200) });
  const commentPlace = (c: CommentPlace) => {
    const at = c.visual ? findVisual(project.report, c.visual)?.page.name : c.page;
    return pages.findIndex((p) => p.name === at);
  };
  const goToComment = (c: CommentPlace) => {
    const i = commentPlace(c);
    if (i < 0) return;
    if (i !== pageIndex) selectPage(i);
    selectVisual(c.visual ?? undefined);
  };
  const commentItem = (v: Visual): MenuItem[] => {
    if (!comments) return [];
    const n = openCount(comments.comments, v.name);
    return [{ label: n ? `Comments (${n})` : 'Comment', icon: <MessageSquare size={16} aria-hidden="true" />, onSelect: () => { selectVisual(v.name); setCommentsPane('open'); }, divider: true }];
  };
  /** Opens the visual's format options. On a narrow screen the panes lie over each other, so the others make room. */
  const formatVisual = (name: string) => {
    selectVisual(name);
    setVizTab('format');
    setVizOpen(true);
    if (!isNarrow()) return;
    setDataOpen(false);
    setCommentsPane('off');
    // Past the grid of types, which fills most of a phone.
    requestAnimationFrame(() => document.querySelector('.odx-vizpane__tabs')?.scrollIntoView?.({ block: 'start' }));
  };
  const removeVisualNamed = (name: string) => {
    if (edit((r) => removeVisual(r, name))) {
      setSelected(undefined);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.odx-shell__stage .canvas-outer')?.focus());
    }
  };
  const duplicateVisualNamed = (name: string) => {
    const copy = run((r) => {
      const out = duplicateVisual(r, name);
      return { report: out.report, value: out.visual };
    });
    if (copy) selectVisual(copy, true);
  };
  // The clipboard holds a visual of this report, not of the computer: other programs can't use one.
  const [copied, setCopied] = useState<Visual>();
  /** Format painter: the visual whose look the next one chosen gets. */
  const [painter, setPainter] = useState<Visual>();
  const copyVisual = () => { if (editable && builderVisual) { setCopied(builderVisual); say('success', `${describe(builderVisual)} copied`); } };
  const cutVisual = () => { if (editable && builderVisual) { setCopied(builderVisual); removeVisualNamed(builderVisual.name); } };
  const pasteCopied = () => {
    if (!editable || !copied) return;
    const name = run((r) => {
      const out = pasteVisual(r, page.name, copied);
      return { report: out.report, value: out.visual };
    });
    if (name) selectVisual(name, true);
  };
  const chooseVisual = (name: string | undefined) => {
    if (painter && name && name !== painter.name) {
      const target = findVisual(project.report, name)?.visual;
      if (target && edit((r) => paintFormat(r, painter, name))) say('success', `${describe(target)} now looks like ${describe(painter)}`);
      setPainter(undefined);
    }
    selectVisual(name);
  };
  const canvasEditing: CanvasEditing | undefined = editable ? {
    onRect: (name, rect) => edit((r) => moveResize(r, name, rect)),
    onRemove: removeVisualNamed,
    onDuplicate: duplicateVisualNamed,
    onDropField: (drag, target) => {
      if ('visual' in target) {
        if (drag.from?.visual === target.visual) return;
        selectVisual(target.visual);
        edit((r) => addToVisual(r, target.visual, drag.field));
      } else newVisualWith(drag.field, target.at);
    },
    describe,
    menuItems: (v) => [
      ...(actionOf(v) ? [{ label: describeAction(actionOf(v)!, project.report), icon: <Link size={16} aria-hidden="true" />, onSelect: () => runAction(actionOf(v)!), divider: true }] : []),
      ...explainable(v).map((m, i) => ({ label: `Explain ${m.name}`, icon: <CircleHelp size={16} aria-hidden="true" />, onSelect: () => setExplaining({ measure: m, visual: v }), divider: i === 0 })),
      ...commentItem(v),
      { label: 'Format', icon: <Paintbrush size={16} aria-hidden="true" />, onSelect: () => formatVisual(v.name), divider: true },
      { label: 'Duplicate', icon: <Copy size={16} aria-hidden="true" />, onSelect: () => duplicateVisualNamed(v.name) },
      { label: 'Delete', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: () => removeVisualNamed(v.name) },
    ],
  } : undefined;
  // A project folder: move, resize and delete only. Grouped visuals are left alone.
  const layoutEditable = folder !== undefined && !offReport && page !== undefined;
  const grouped = (name: string) => {
    const v = findVisual(project.report, name)?.visual;
    if (!v || !isGrouped(v)) return false;
    say('error', 'Grouped visuals can\u2019t be moved or deleted here yet.');
    return true;
  };
  const elementActions = { run: runAction, editing: editable || layoutEditable || mobileEditable, pending: state.draft !== undefined };
  const layoutEditing: CanvasEditing | undefined = layoutEditable ? {
    onRect: (name, rect) => { if (!grouped(name)) edit((r) => moveLayout(r, name, rect)); },
    onRemove: (name) => { if (!grouped(name)) removeVisualNamed(name); },
    onDuplicate: () => say('error', 'Duplicating isn\u2019t available for Power BI projects yet.'),
    onDropField: () => {},
    describe,
    menuItems: (v) => (isGrouped(v) ? [] : [
      { label: 'Delete', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: () => removeVisualNamed(v.name) },
    ]),
  } : undefined;
  const mobileEditing: CanvasEditing | undefined = mobileEditable ? {
    onRect: (name, rect) => edit((r) => placeMobile(r, page.name, name, rect)),
    onRemove: (name) => { if (edit((r) => removeMobile(r, page.name, name))) setSelected(undefined); },
    onDuplicate: () => say('error', 'Duplicate visuals on the desktop layout.'),
    onDropField: () => say('error', 'Fields are added on the desktop layout.'),
    describe,
    menuItems: (v) => [...commentItem(v), { label: 'Take off the phone layout', icon: <Trash2 size={16} aria-hidden="true" />, onSelect: () => { edit((r) => removeMobile(r, page.name, v.name)); } }],
  } : undefined;
  const renderEmpty = ds ? (v: Visual) => (showsGhost(v, editable) ? <VisualGhost visual={v} editing={editable} /> : undefined) : undefined;

  // Pages
  const addNewPage = () => {
    if (!ds) return;
    const name = run((r) => {
      const out = addPage(r);
      return { report: out.report, value: out.page };
    });
    const list = ds.report.pages;
    const i = list.findIndex((p) => p.name === name);
    if (i >= 0) selectPage(i, list);
  };
  const duplicatePageAt = (i: number) => {
    if (!ds || !pages[i]) return;
    const name = run((r) => {
      const out = duplicatePage(r, pages[i].name);
      return { report: out.report, value: out.page };
    });
    const list = ds.report.pages;
    const at = list.findIndex((p) => p.name === name);
    if (at >= 0) selectPage(at, list);
  };
  const pageEditing = editable ? {
    onAdd: addNewPage,
    onDuplicate: duplicatePageAt,
    onRename: (i: number, name: string) => edit((r) => renamePage(r, pages[i].name, name)),
    onDelete: async (i: number) => {
      const p = pages[i];
      if (!p || pages.length < 2) return;
      if (p.visuals.length > 0) {
        const n = p.visuals.length;
        const ok = await confirmDialog(
          `${p.displayName} and its ${n} visual${n === 1 ? '' : 's'} will be deleted. You can undo this with Ctrl+Z.`,
          { title: 'Delete this page?', confirmLabel: 'Delete', danger: true },
        );
        if (!ok) return;
      }
      if (edit((r) => deletePage(r, p.name))) selectPage(Math.min(i, ds!.report.pages.length - 1), ds!.report.pages);
    },
  } : undefined;

  // Dates in a well, shown by day, month or year: a month or year is a column a date step adds to the table.
  const dates: DateChoices | undefined = ds && {
    grainOf: (table, column) => dateGrainOf(ds, table, column)?.grain,
    showBy: async (visualName, role, index, grain) => {
      const field = ds.report.pages.flatMap((p) => p.visuals).find((v) => v.name === visualName)?.roles[role]?.[index]?.field;
      if (!field) return;
      const r = await columnForGrain(ds, field.table, field.name, grain);
      if (!r.ok) { say('error', r.reason); return; }
      try {
        ds.report = replaceField(ds.report, visualName, role, index, { kind: 'column', table: field.table, name: r.column }, datasetModel(ds));
      } catch (e) {
        if (!(e instanceof BuilderError)) throw e;
        say('error', e.message);
      }
      onProjectChange?.(datasetProject(ds, project.project.name));
    },
  };

  // Measures
  const [measureDialog, setMeasureDialog] = useState<{ measure?: Measure; table?: string }>();
  const [dateDialog, setDateDialog] = useState<'table' | 'compare' | 'mark'>();
  const [formulaDialog, setFormulaDialog] = useState<FormulaTarget>();
  /** The table selected in the Data view: where a new column starts. */
  const dataTable = useRef<string>();
  const noteTable = useCallback((name: string | undefined) => { dataTable.current = name; }, []);
  const makeFormula = async ({ table, name, formula }: { table: string; name: string; formula: string }): Promise<string | undefined> => {
    if (!ds || !formulaDialog) return 'There is no dataset';
    const r = formulaDialog.kind === 'table' ? await addFormulaTable(ds, name, formula) : await applyStep(ds, table, { kind: 'formula', table, to: name, formula });
    if (!r.ok) return r.reason;
    const made = formulaDialog.kind === 'table' ? name : table;
    setFormulaDialog(undefined);
    if (formulaDialog.kind === 'table' || onData) showNewTable(made);
    else onProjectChange?.(datasetProject(ds, project.project.name));
    if (formulaDialog.kind === 'column') say('success', `Column ${name} added to ${table}.`);
    return undefined;
  };
  const refreshModel = () => { if (ds) onProjectChange?.(datasetProject(ds, project.project.name)); setDateDialog(undefined); };
  const submitMeasure = async (m: Measure): Promise<string | undefined> => {
    if (!ds) return 'There is no dataset';
    const old = measureDialog?.measure;
    const r = old ? await updateMeasure(ds, old.table, old.name, m) : await addMeasure(ds, m);
    if (!r.ok) return r.reason;
    onProjectChange?.(datasetProject(ds, project.project.name));
    setMeasureDialog(undefined);
    say('success', old ? `Measure ${m.name.trim()} saved` : `Measure ${m.name.trim()} created. Find it in the Data pane under ${m.table}.`);
    return undefined;
  };
  const deleteMeasure = async (m: Measure) => {
    if (!ds) return;
    const ok = await confirmDialog(`Visuals that use ${m.name} lose it. You can't undo deleting a measure.`, {
      title: `Delete measure ${m.name}?`, confirmLabel: 'Delete', danger: true,
    });
    if (!ok) return;
    const r = await removeMeasure(ds, m.table, m.name);
    if (!r.ok) { say('error', r.reason); return; }
    onProjectChange?.(datasetProject(ds, project.project.name));
    say('success', `Measure ${m.name} deleted`);
  };
  const newMeasure = (table?: string) => setMeasureDialog({ table: table ?? (builderVisual && Object.values(builderVisual.roles).flat()[0]?.field.table) });

  // Undo and redo from the keyboard, anywhere but in a text field or a dialog.
  // Escape anywhere outside a text field, menu or dialog lets go of the selected visual.
  const undoRedo = useRef({ undo: editor.undo, redo: editor.redo, on: false, deselect: () => {}, copy: () => {}, cut: () => {}, paste: () => {} });
  undoRedo.current = { undo: editor.undo, redo: editor.redo, on: (ds !== undefined || folder !== undefined) && !offReport, deselect: () => { setSelected(undefined); setPainter(undefined); }, copy: copyVisual, cut: cutVisual, paste: pasteCopied };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const u = undoRedo.current;
      if (!u.on || typing(e.target) || document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (e.key === 'Escape' && !e.defaultPrevented) { u.deselect(); return; }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      // Text marked on the page is copied as text.
      if (!e.shiftKey && (k === 'c' || k === 'x') && !window.getSelection()?.toString()) { if (k === 'c') u.copy(); else u.cut(); return; }
      if (!e.shiftKey && k === 'v') { u.paste(); return; }
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); u.undo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); u.redo(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const hideVisual = (name: string, hidden: boolean) => {
    if (edit((r) => setHidden(r, name, hidden)) && hidden && selected === name) setSelected(undefined);
  };

  const exportItems: MenuItem[] = [
    { label: 'This page as PNG', icon: <Image size={16} aria-hidden="true" />, onSelect: () => void exportPagePng() },
    { label: 'Report as PDF', icon: <FileText size={16} aria-hidden="true" />, onSelect: () => void exportPdf() },
    { label: 'Report as a web page (HTML)', icon: <FileCode size={16} aria-hidden="true" />, onSelect: () => void exportHtml() },
    { label: "Selected visual's data (Excel)", icon: <FileSpreadsheet size={16} aria-hidden="true" />, onSelect: () => void exportSelected('xlsx'), disabled: selected === undefined, divider: true },
    { label: "Selected visual's data (CSV)", icon: <Table size={16} aria-hidden="true" />, onSelect: () => void exportSelected('csv'), disabled: selected === undefined },
  ];
  const exportTitle = offReport ? 'Export is available in the Report view' : !page ? 'Export needs a report page' : 'Export';
  /** Insert from the ribbon: works from the Data view too, which then gives way to the report. */
  const insert = (type: BuilderVisualType) => { setView('report'); addOfType(type); };
  const icon = (type: BuilderVisualType, size: number) => {
    const Icon = VISUAL_ICONS[type];
    return <Icon size={size} aria-hidden="true" />;
  };
  const visualCommand = (type: BuilderVisualType, size: 'large' | 'small') => ({
    id: `insert-${type}`, label: typeLabel(type), size, icon: icon(type, size === 'large' ? 20 : 16),
    title: `Add a ${typeLabel(type).toLowerCase()} to the page`, onSelect: () => insert(type),
  });
  const newVisualMenu: MenuItem[] = VISUAL_TYPES.filter((t) => t.type !== 'textbox' && (!simple || SIMPLE_VISUALS.includes(t.type)))
    .map(({ type, label }) => ({ label, icon: icon(type, 16), onSelect: () => insert(type) }));
  const quickMeasureCommand = {
    id: 'quick-measure', label: 'Quick measure', icon: <QuickMeasure size={20} aria-hidden="true" />,
    title: 'Choose a common calculation; the app writes the formula', onSelect: () => setQuickOpen(true),
  };
  const measureCommand = {
    id: 'new-measure', label: 'New measure', icon: <SquareFunction size={20} aria-hidden="true" />,
    title: 'Write a DAX formula that computes a value, such as a total or a ratio', onSelect: () => newMeasure(),
  };
  const noTables = model.tables.length === 0;
  const formulaCommands = [
    {
      id: 'new-column', label: 'New column', icon: <ColumnAdd size={20} aria-hidden="true" />, disabled: noTables, title: 'Write a DAX formula that is worked out for each row of a table',
      onSelect: () => setFormulaDialog({ kind: 'column', table: onData ? dataTable.current : builderVisual && Object.values(builderVisual.roles).flat()[0]?.field.table }),
    },
    { id: 'new-table', label: 'New table', icon: <EnterData size={20} aria-hidden="true" />, title: 'Write a DAX formula that gives the rows of a table', onSelect: () => setFormulaDialog({ kind: 'table' }) },
  ];
  const exportCommand = {
    id: 'export', label: 'Export', icon: <Download size={20} aria-hidden="true" />, title: exportTitle, menu: exportItems,
    disabled: !page || offReport, busy, busyLabel: 'Exporting',
  };
  const saveNow = () => void (folder ? saveFolder() : save());
  const quick = (ds || folder) && (
    <>
      <IconButton
        className="odx-titletools__save" label={saving ? 'Saving' : 'Save'} icon={saving ? <Spinner size={16} label="Saving" /> : <Save size={20} aria-hidden="true" />}
        title={folder ? 'Save into the project folder (Ctrl+S)' : linked ? 'Save to your account (Ctrl+S)' : 'Save this report and its data to a file (Ctrl+S)'}
        aria-busy={saving || undefined} disabled={folder !== undefined && !folderUnsaved} onClick={() => { if (!saving) saveNow(); }}
      />
      <IconButton label="Undo" icon={<Undo2 size={20} aria-hidden="true" />} title="Undo (Ctrl+Z)" disabled={!editor.canUndo || offReport} onClick={editor.undo} />
      <IconButton label="Redo" icon={<Redo2 size={20} aria-hidden="true" />} title="Redo (Ctrl+Y)" disabled={!editor.canRedo || offReport} onClick={editor.redo} />
    </>
  );
  const performancePaneToggle = { shown: performancePane !== 'off', toggle: () => setPerformancePane((s) => (s === 'off' ? 'open' : 'off')) };
  const optimize = optimizeTab({
    paused: queries.paused, setPaused: (paused) => setQueries((q) => ({ ...q, paused })), refresh: refreshVisuals, performance: performancePaneToggle, offReport,
    slicerButtons: ds && page ? slicerButton : undefined,
  });
  const help = helpTab({ shortcuts: () => setShortcutsOpen(true) });
  const fileMenu: MenuItem[] = [
    { label: 'Show the guide', icon: <CircleHelp size={16} aria-hidden="true" />, onSelect: () => window.dispatchEvent(new Event('odx-guide')) },
    ...(onHome ? [{ label: 'Start page', icon: <House size={16} aria-hidden="true" />, onSelect: () => void goHome() }] : []),
    ...(ds ? [{ label: 'Save', icon: <Save size={16} aria-hidden="true" />, onSelect: () => void save(), disabled: saving }] : []),
    ...(ds && account && !linked ? [{ label: 'Save to account', icon: <CloudUpload size={16} aria-hidden="true" />, onSelect: () => void saveToAccount(), disabled: saving }] : []),
    ...(ds && canShare ? [{ label: 'Share', icon: <Share2 size={16} aria-hidden="true" />, onSelect: () => setShareOpen(true) }] : []),
    ...(comments ? [{ label: 'Comments', icon: <MessageSquare size={16} aria-hidden="true" />, onSelect: () => { setView('report'); setCommentsPane('open'); } }] : []),
    ...(ds && linked ? [{ label: 'Version history', icon: <History size={16} aria-hidden="true" />, onSelect: () => setHistoryOpen(true), disabled: saving }] : []),
    ...(ds && linked ? [{ label: 'Save a copy to this computer', icon: <Download size={16} aria-hidden="true" />, onSelect: () => void saveFile(), disabled: saving }] : []),
    ...(folder ? [{ label: 'Save', icon: <Save size={16} aria-hidden="true" />, onSelect: () => void saveFolder(), disabled: !folderUnsaved || saving }] : []),
    ...(ds ? [{ label: simple ? 'Show all tools' : 'Simple mode', icon: <SimpleMode size={16} aria-hidden="true" />, onSelect: toggleSimple }] : []),
    { label: 'Export this page as PNG', icon: <Image size={16} aria-hidden="true" />, onSelect: () => void exportPagePng(), disabled: busy || !page || offReport, divider: true },
    { label: 'Export report as PDF', icon: <FileText size={16} aria-hidden="true" />, onSelect: () => void exportPdf(), disabled: busy || !page || offReport },
    { label: 'Export report as a web page (HTML)', icon: <FileCode size={16} aria-hidden="true" />, onSelect: () => void exportHtml(), disabled: busy || !page || offReport },
  ];
  const view_ = viewTab({
    simple: ds ? toggleSimple : undefined,
    prefs: viewPrefs, setPrefs: setViewPrefs, setPageView, movable: ds !== undefined || folder !== undefined, offReport,
    mobile: ds && page ? { on: mobile, disabled: phone && !hasMobile(page), toggle: () => { setMobileChosen(!mobile); setZoom(undefined); setSelected(undefined); } } : undefined,
    panes: {
      filters: { shown: filtersOpen, toggle: () => setFiltersOpen((o) => !o) },
      viz: ds && !mobile ? { shown: vizOpen, toggle: () => setVizOpen((o) => !o) } : undefined,
      data: ds && !mobile ? { shown: dataOpen, toggle: () => setDataOpen((o) => !o) } : undefined,
      selection: { shown: selectionPane !== 'off', toggle: () => setSelectionPane((s) => (s === 'off' ? 'open' : 'off')) },
      ...(ds ? {
        bookmarks: { shown: bookmarksPane !== 'off', toggle: () => setBookmarksPane((s) => (s === 'off' ? 'open' : 'off')) },
        sync: { shown: syncPane !== 'off', toggle: () => setSyncPane((s) => (s === 'off' ? 'open' : 'off')) },
      } : {}),
      performance: performancePaneToggle,
    },
  });
  const design = designTab({ report: project.report, page, edit: editor.edit, offReport, customise: setThemePart, importFile: () => themeInput.current?.click(),
    download: () => void downloadBlob(new Blob([themeFile(project.report.theme)], { type: 'application/json' }), `${reportName} theme.json`)
      .catch((e) => say('error', `Could not save the theme: ${messageOf(e)}`)),
  });
  const useThemeFile = async (file: File) => {
    const text = await file.text();
    const done = run((r) => {
      const out = importTheme(r, text, file.name);
      return { report: out.report, value: out };
    });
    if (done) say('success', `Theme ${done.name} applied.${done.note ? ` ${done.note}` : ''}`);
  };
  const datasetTabs: RibbonTab[] = [
    {
      id: 'home', label: 'Home', groups: [
        {
          id: 'clipboard', label: 'Clipboard', commands: [
            { id: 'paste', label: 'Paste', icon: <ClipboardPaste size={20} aria-hidden="true" />, title: 'Paste the copied visual on this page (Ctrl+V)', disabled: !copied || !editable, onSelect: pasteCopied },
            { id: 'cut', label: 'Cut', size: 'small', icon: <Cut size={16} aria-hidden="true" />, title: 'Cut the selected visual (Ctrl+X)', disabled: !builderVisual || !editable, onSelect: cutVisual },
            { id: 'copy', label: 'Copy', size: 'small', icon: <Copy size={16} aria-hidden="true" />, title: 'Copy the selected visual (Ctrl+C)', disabled: !builderVisual || !editable, onSelect: copyVisual },
            {
              id: 'format-painter', label: 'Format painter', size: 'small', icon: <FormatPainter size={16} aria-hidden="true" />, pressed: painter !== undefined,
              title: "Copy the selected visual's look, then click the visual to give it to", disabled: (!builderVisual && !painter) || !editable,
              onSelect: () => { setPainter(painter ? undefined : builderVisual); if (!painter) say('success', 'Now click the visual that should get this look.'); },
            },
          ],
        },
        {
          id: 'data', label: 'Data', commands: [{
            id: 'add-data', label: 'Get data', icon: <FilePlus2 size={20} aria-hidden="true" />,
            title: 'Add tables from Excel or CSV files', busy: imp.status !== '', busyLabel: 'Adding data',
            onSelect: () => addPicker.current?.click(),
          }, {
            id: 'update-data', label: 'Update data', icon: <UpdateData size={20} aria-hidden="true" />,
            title: 'Put a newer file into a table and keep the report', onSelect: () => setUpdateOpen(true),
          }, {
            id: 'enter-data', label: 'Enter data', icon: <EnterData size={20} aria-hidden="true" />,
            title: 'Type a small table, or paste one from Excel', onSelect: () => setEnterOpen(true),
          }],
        },
        {
          id: 'queries', label: 'Queries', commands: [
            {
              id: 'transform-data', label: 'Transform data', icon: <Transform size={20} aria-hidden="true" />,
              title: 'Clean and shape your tables in the Data view', onSelect: () => selectView('data'),
            },
            {
              id: 'merge-queries', label: 'Merge queries', size: 'small', icon: <Merge size={16} aria-hidden="true" />,
              title: 'Join two tables on matching key columns into a new table', onSelect: () => setQueryDialog('merge'),
            },
            {
              id: 'append-queries', label: 'Append queries', size: 'small', icon: <BetweenHorizontalEnd size={16} aria-hidden="true" />,
              title: 'Stack the rows of two or more tables into a new table', onSelect: () => setQueryDialog('append'),
            },
            {
              id: 'sql-query', label: 'SQL query', size: 'small', icon: <SquareTerminal size={16} aria-hidden="true" />,
              title: 'Query your tables with SQL in the SQL view', onSelect: () => selectView('sql'),
            },
          ],
        },
        {
          id: 'insert', label: 'Insert', commands: [
            { id: 'new-visual', label: 'New visual', icon: <LayoutGrid size={20} aria-hidden="true" />, title: 'Add a visual to the page', menu: newVisualMenu },
            { id: 'text-box', label: 'Text box', icon: <Type size={20} aria-hidden="true" />, title: 'Add a text box to the page', onSelect: () => insert('textbox') },
          ],
        },
        { id: 'calculations', label: 'Calculations', commands: [measureCommand, quickMeasureCommand] },
        ...(account?.ask ? [{
          id: 'ai', label: 'AI', commands: [{
            id: 'ask-ai', label: 'Ask AI', icon: <MessageSquare size={20} aria-hidden="true" />,
            title: 'Describe the charts you want in your own words', disabled: !page, onSelect: () => setAskOpen(true),
          }],
        }] : []),
        {
          id: 'share', label: 'Share', commands: [exportCommand, ...(simple ? [{
            id: 'show-all', label: 'Show all tools', icon: <SimpleMode size={20} aria-hidden="true" />, title: 'Leave simple mode', onSelect: toggleSimple,
          }] : []), ...(account && !linked ? [{
            id: 'save-account', label: 'Save to account', icon: <CloudUpload size={20} aria-hidden="true" />,
            title: 'Keep this report in your account, to open it on your other devices', onSelect: () => void saveToAccount(),
          }] : []), ...(canShare ? [{
            id: 'share', label: 'Share', icon: <Share2 size={20} aria-hidden="true" />,
            title: 'Let other people view or edit this report', onSelect: () => setShareOpen(true),
          }] : [])],
        },
      ],
    },
    {
      id: 'insert', label: 'Insert', groups: [
        {
          id: 'pages', label: 'Pages', commands: [{
            id: 'new-page', label: 'New page', icon: <Plus size={20} aria-hidden="true" />, title: 'Add a page to the report',
            menu: [
              { label: 'Blank page', icon: <Plus size={16} aria-hidden="true" />, onSelect: () => { setView('report'); addNewPage(); } },
              { label: 'Duplicate this page', icon: <Copy size={16} aria-hidden="true" />, disabled: !page, onSelect: () => { setView('report'); duplicatePageAt(pageIndex); } },
            ],
          }],
        },
        {
          id: 'charts', label: 'Charts', commands: [
            visualCommand('clusteredColumnChart', 'large'),
            // In threes, one column each: names of a like length together keep the tab narrow enough for a laptop.
            visualCommand('clusteredBarChart', 'small'), visualCommand('lineChart', 'small'), visualCommand('areaChart', 'small'),
            visualCommand('columnChart', 'small'), visualCommand('barChart', 'small'), visualCommand('lineClusteredColumnComboChart', 'small'),
            visualCommand('hundredPercentStackedColumnChart', 'small'), visualCommand('hundredPercentStackedBarChart', 'small'), visualCommand('lineStackedColumnComboChart', 'small'),
            visualCommand('pieChart', 'small'), visualCommand('donutChart', 'small'), visualCommand('scatterChart', 'small'),
            {
              id: 'more-charts', label: 'More', size: 'large' as const, icon: <LayoutGrid size={20} aria-hidden="true" />, title: 'Every other kind of visual',
              menu: MORE_VISUALS.flatMap(({ section, types }) => types.map((type, i) => ({ label: typeLabel(type), icon: icon(type, 16), section: i === 0 ? section : undefined, onSelect: () => insert(type) }))),
            },
          ],
        },
        { id: 'figures', label: 'Data', commands: [visualCommand('tableEx', 'large'), visualCommand('pivotTable', 'large'), visualCommand('card', 'small'), visualCommand('kpi', 'small'), visualCommand('slicer', 'small')] },
        { id: 'elements', label: 'Elements', commands: [
          visualCommand('textbox', 'large'),
          {
            id: 'buttons', label: 'Buttons', size: 'small', icon: <ButtonIcon size={16} aria-hidden="true" />, title: 'Add a button that does something when clicked', disabled: !page,
            menu: [
              { label: 'Blank', icon: <ButtonIcon size={16} aria-hidden="true" />, onSelect: () => insertElement({ type: 'actionButton', settings: [['general.text', 'Button']] }) },
              ...pages.filter((p) => p !== page).slice(0, 12).map((p, i) => ({
                label: p.displayName, icon: <FileText size={16} aria-hidden="true" />, section: i === 0 ? 'Go to page' : undefined,
                onSelect: () => insertElement({ type: 'actionButton', settings: [['general.text', p.displayName]], action: { type: 'page', page: p.name } }),
              })),
              ...(project.report.bookmarks ?? []).slice(0, 12).map((b, i) => ({
                label: b.displayName, icon: <BookmarkIcon size={16} aria-hidden="true" />, section: i === 0 ? 'Show a bookmark' : undefined,
                onSelect: () => insertElement({ type: 'actionButton', settings: [['general.text', b.displayName]], action: { type: 'bookmark', bookmark: b.name } }),
              })),
              { label: 'Back', icon: <Undo2 size={16} aria-hidden="true" />, divider: true, onSelect: () => insertElement({ type: 'actionButton', settings: [['general.text', 'Back']], action: { type: 'back' } }) },
              { label: 'Clear all slicers', icon: <RotateCcw size={16} aria-hidden="true" />, onSelect: () => slicerButton('clearSlicers') },
              { label: 'Apply all slicers', icon: <ApplySlicers size={16} aria-hidden="true" />, onSelect: () => slicerButton('applySlicers') },
              { label: 'Web address', icon: <Link size={16} aria-hidden="true" />, onSelect: () => insertElement({ type: 'actionButton', settings: [['general.text', 'Open link']], action: { type: 'web', url: '' } }) },
            ],
          },
          {
            id: 'shapes', label: 'Shapes', size: 'small', icon: <Shapes size={16} aria-hidden="true" />, title: 'Add a shape to the page', disabled: !page,
            menu: SHAPES.map((s) => ({
              label: SHAPE_LABELS[s], icon: <Shapes size={16} aria-hidden="true" />,
              onSelect: () => insertElement({ type: 'shape', settings: [['shape.tileShape', s]], ...(s === 'line' ? { size: { width: 320, height: 16 } } : {}) }),
            })),
          },
          { id: 'image', label: 'Image', size: 'small', icon: <Image size={16} aria-hidden="true" />, title: 'Add a picture from this device', disabled: !page, onSelect: () => pictureInput.current?.click() },
        ] },
      ],
    },
    {
      id: 'modeling', label: 'Modeling', groups: [
        {
          id: 'relationships', label: 'Relationships', commands: [{
            id: 'manage-relationships', label: 'Manage relationships', icon: <ListTree size={20} aria-hidden="true" />,
            title: 'See, change and delete relationships in the Model view', onSelect: () => selectView('model'),
          }, {
            id: 'new-relationship', label: 'New relationship', icon: <Network size={20} aria-hidden="true" />,
            title: 'Relate a column of one table to the matching column of another, in the Model view',
            onSelect: () => { selectView('model'); setRelationshipRequest((n) => n + 1); },
          }],
        },
        { id: 'calculations', label: 'Calculations', commands: [measureCommand, quickMeasureCommand, ...formulaCommands] },
        {
          id: 'time', label: 'Calendars', commands: [{
            id: 'date-table', label: 'Date table', icon: <CalendarDays size={20} aria-hidden="true" />,
            title: 'Make a table of every day with its year, quarter and month, related to your dates', onSelect: () => setDateDialog('table'),
          }, {
            id: 'mark-date-table', label: 'Mark as date table', icon: <DateMark size={20} aria-hidden="true" />, disabled: noTables,
            title: 'Use a date table of your own for time comparisons', onSelect: () => setDateDialog('mark'),
          }, {
            id: 'time-comparison', label: 'Time comparison', icon: <CalendarClock size={20} aria-hidden="true" />,
            title: 'Make measures such as year to date and the change from last year', onSelect: () => setDateDialog('compare'),
          }],
        },
        {
          id: 'formatting', label: 'Formatting', commands: [{
            id: 'default-formats', label: 'Default formats', icon: <Formats size={20} aria-hidden="true" />,
            title: 'How the report shows numbers, money and dates', onSelect: () => setFormatsOpen(true),
          }],
        },
      ],
    },
    design,
    view_,
    optimize,
    help,
  ];
  const folderTabs: RibbonTab[] = [
    {
      id: 'home', label: 'Home', groups: [
        { id: 'share', label: 'Share', commands: [exportCommand] },
      ],
    },
    view_,
    optimize,
    help,
  ];
  const ribbon = ds ? (simple ? simplify(datasetTabs) : datasetTabs) : folder ? folderTabs : [view_, optimize, help];
  const searchable = () => [
    ...commandsOf(ribbon),
    ...pages.map((p, i) => ({ id: `page-${p.name}`, label: p.displayName, where: 'Page', run: () => { setView('report'); selectPage(i); } })),
  ];
  const relCount = project.model.relationships.length;
  const modelStatus = `${project.model.tables.length} ${project.model.tables.length === 1 ? 'table' : 'tables'}, ${relCount} ${relCount === 1 ? 'relationship' : 'relationships'}`;
  const issueCount = `${project.issues.length} issue${project.issues.length === 1 ? '' : 's'} while loading`;

  return (
    <div className="report-view odx-shell">
      <AppHeader
        title="OpenData Explorer" subtitle={project.project.name} badge={ds ? (unsaved ? 'Not saved' : viewOnly ? 'View only' : linked ? 'Saved to account' : 'Saved') : folder ? (folderUnsaved ? 'Not saved' : 'Layout editing') : 'Read-only'}
        onHome={onHome ? () => void goHome() : undefined}
        quick={quick} search={<CommandSearch items={searchable} />}
        actions={comments || cloud.others.length > 0 ? (
          <>
            {cloud.others.length > 0 && <OthersHere others={cloud.others} />}
            {comments && (
              <button
                type="button" className="odx-btn odx-btn--subtle" aria-pressed={commentsPane === 'open' && !offReport} title="Comments"
                aria-label={commentsOpen ? `Comments, ${commentsOpen} open` : 'Comments'}
                onClick={() => { const shut = commentsPane === 'open' && !offReport; setView('report'); setCommentsPane(shut ? 'off' : 'open'); }}
              >
                <MessageSquare size={16} aria-hidden="true" />
                {commentsOpen > 0 && <span>{commentsOpen}</span>}
              </button>
            )}
          </>
        ) : undefined}
      />
      <Ribbon
        tabs={ribbon} file={fileMenu}
        collapsed={phoneRibbon ?? viewPrefs.ribbonCollapsed}
        onCollapsedChange={(c) => (phoneRibbon === undefined ? setViewPrefs({ ribbonCollapsed: c }) : setPhoneRibbon(c))}
      />
      {ds && (
          <input
            ref={addPicker} type="file" hidden multiple accept={pickerTypes(IMPORT_EXTENSIONS.join(','))}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void addData(picked);
            }}
          />
      )}
      {ds && (
          <input
            ref={pictureInput} type="file" hidden accept={pickerTypes(PICTURE_ACCEPT)} aria-label="Picture file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void insertPicture(file);
            }}
          />
      )}
      {ds && (
          <input
            ref={themeInput} type="file" hidden accept={pickerTypes('.json')} aria-label="Theme file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void useThemeFile(file);
            }}
          />
      )}
      <div className="odx-shell__body">
        <ViewRail views={simple ? VIEWS.filter((v) => v.id !== 'model') : ds ? DATASET_VIEWS : VIEWS} current={view} onSelect={selectView} />
        {/* The report's own wallpaper colour, if it defines one; otherwise the CSS gives --odx-bg. */}
        <main className="odx-shell__main" style={outspace ? { background: outspace } : undefined}>
          {cloud.gone && (
            <div className="odx-shell__banner">
              <Banner tone="warning">This report is no longer in your account, or is no longer shared with you. What you see is still open here.</Banner>
            </div>
          )}
          {cloud.offer && (
            <div className="odx-shell__banner">
              <Banner tone="info" title="A newer version was saved elsewhere">
                <span className="odx-newer">
                  <Button onClick={() => void cloud.loadNewer()}>Load it</Button>
                  {unsaved && <Button onClick={() => void cloud.save('copy')}>Keep mine as a copy</Button>}
                </span>
              </Banner>
            </div>
          )}
          {askOpen && account && ds && <AskDialog account={account} model={model} onPlan={addPlan} onClose={() => setAskOpen(false)} />}
          {historyOpen && link && <HistoryDialog reportId={link.id} name={link.name} onRestore={cloud.restore} onClose={() => setHistoryOpen(false)} />}
          {shareOpen && link && <ShareDialog reportId={link.id} name={link.name} onClose={() => setShareOpen(false)} />}
          {saveError && (
            <div className="odx-shell__banner">
              <Banner tone="error" title="Could not save" onDismiss={() => setSaveError(undefined)}>{saveError}</Banner>
            </div>
          )}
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
          {project.layoutOnlyReason === undefined && (project.layoutOnly || project.issues.length > 0) && !issuesDismissed && !(offReport && project.dataset) && (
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
          {onModel ? (
            <ModelView project={project} onChange={onProjectChange} newRequest={relationshipRequest} />
          ) : onSql ? (
            <SqlView
              project={project} state={sql} onState={setSql}
              onSaved={() => { if (ds) onProjectChange?.(datasetProject(ds, project.project.name)); }}
            />
          ) : onData ? (
            <>
              <DataView project={project} onFormat={ds ? (table, column) => setColumnFormat({ table, column }) : undefined} onStatus={setDataStatus} onTable={noteTable} onChange={onProjectChange} focusOnMount={handoff} reveal={reveal} />
              {toast && <div className="odx-dataview__toast"><Toast tone={toast.tone} message={toast.message} onDismiss={dismissNotice} /></div>}
            </>
          ) : (
            <>
              <div
                id={PAGE_STAGE_ID} className={ds ? 'odx-shell__stage odx-shell__stage--build' : 'odx-shell__stage'}
                role={page ? 'tabpanel' : undefined} aria-labelledby={page ? pageTabId(pageIndex) : undefined}
              >
                {shown
                  ? (
                    <QueryRunContext.Provider value={queries}>
                    <ElementActionContext.Provider value={elementActions}>
                    <Canvas tracker={liveTracker}
                      key={mobile ? `${shown.name} phone` : shown.name} project={project} page={shown} state={state} dispatch={onPageAction} grouping={grouping}
                      selected={selected} onSelect={chooseVisual} menus canvasRef={liveCanvas}
                      editing={canvasEditing ?? mobileEditing ?? layoutEditing} renderEmpty={renderEmpty}
                      view={{
                        gridlines: viewPrefs.gridlines, snap: viewPrefs.snap, lock: viewPrefs.lock,
                        fit: mobile ? (phone ? 'width' : 'actual') : viewPrefs.pageView, zoom, onScale: setScale,
                      }}
                    />
                    </ElementActionContext.Provider>
                    </QueryRunContext.Provider>
                  )
                  : <p className="odx-shell__empty">This report has no pages.</p>}
                {editable && page.visuals.length === 0 && <EmptyCanvas onAdd={(t) => addOfType(t)} onSuggest={() => void suggestCharts()} onTemplate={setTemplateId} onAddData={model.tables.length === 0 ? () => addPicker.current?.click() : undefined} />}
                {mobileEditable && page.visuals.length > 0 && !hasMobile(page) && (
                  <div className="odx-phone-empty">
                    <p>Nothing is on this page&apos;s phone layout yet.</p>
                    <Button variant="primary" onClick={() => edit((r) => arrangeMobile(r, page.name))}>Arrange automatically</Button>
                  </div>
                )}
                {toast && <Toast tone={toast.tone} message={toast.message} onDismiss={dismissNotice} />}
              </div>
              {pages.length > 0 && <PageTabs pages={pages} current={pageIndex} onSelect={selectPage} editing={pageEditing} />}
            </>
          )}
        </main>
        {comments && commentTarget && !offReport && commentsPane !== 'off' && (
          <SidePane title="Comments" className="odx-sidepane--comments" open={commentsPane === 'open'} onToggle={() => setCommentsPane((x) => (x === 'open' ? 'collapsed' : 'open'))}>
            <CommentsPane data={comments} target={commentTarget} exists={(c) => commentPlace(c) >= 0} onGo={goToComment} />
          </SidePane>
        )}
        {page && !offReport && selectionPane !== 'off' && (
          <SidePane
            title="Selection" open={selectionPane === 'open'} className="odx-sidepane--selection"
            onToggle={() => setSelectionPane((x) => (x === 'open' ? 'collapsed' : 'open'))}
          >
            <SelectionPane
              page={page} selected={visual?.name} describe={describe} onSelect={(n) => selectVisual(n)}
              onToggleHidden={editable ? hideVisual : undefined}
              onMove={editable ? (n, to) => edit((r) => moveOrder(r, n, to)) : undefined}
            />
          </SidePane>
        )}
        {ds && page && !offReport && bookmarksPane !== 'off' && (
          <SidePane
            title="Bookmarks" open={bookmarksPane === 'open'} className="odx-sidepane--selection"
            onToggle={() => setBookmarksPane((x) => (x === 'open' ? 'collapsed' : 'open'))}
          >
            <BookmarksPane
              report={project.report} edit={edit} onShow={showBookmark}
              onAdd={() => { edit((r) => addBookmark(r, page.name, state).report); }}
              onUpdate={(b) => { if (edit((r) => updateBookmark(r, b.name, page.name, state))) say('success', `${b.displayName} now keeps this view.`); }}
            />
          </SidePane>
        )}
        {ds && page && !offReport && syncPane !== 'off' && (
          <SidePane
            title="Sync slicers" open={syncPane === 'open'} className="odx-sidepane--selection"
            onToggle={() => setSyncPane((x) => (x === 'open' ? 'collapsed' : 'open'))}
          >
            <SyncPane report={project.report} visual={visual} edit={edit} />
          </SidePane>
        )}
        {mobileEditable && (
          <SidePane title="Page visuals" open={mobilePaneOpen} onToggle={() => setMobilePaneOpen((o) => !o)} className="odx-sidepane--build">
            <MobilePane page={page} describe={describe} edit={edit} onSelect={(n) => selectVisual(n)} onDone={() => { setMobileChosen(false); setSelected(undefined); }} />
          </SidePane>
        )}
        {page && !offReport && performancePane !== 'off' && (
          <SidePane
            title="Performance analyzer" open={performancePane === 'open'} className="odx-sidepane--selection"
            onToggle={() => setPerformancePane((x) => (x === 'open' ? 'collapsed' : 'open'))}
          >
            <PerformancePane page={page} tracker={liveTracker} describe={describe} selected={visual?.name} onSelect={(n) => selectVisual(n)} onRefresh={refreshVisuals} />
          </SidePane>
        )}
        {page && !offReport && (
          <SidePane title="Filters" open={filtersOpen} onToggle={() => setFiltersOpen((o) => !o)} className={ds ? 'odx-sidepane--build' : undefined}>
            <FilterPane
              project={project} page={page} visual={visual} state={state} dispatch={dispatch} grouping={grouping}
              editing={editable ? {
                onCondition: (name, condition) => { if (edit((r) => setFilterCondition(r, name, condition))) dispatch({ type: 'forgetFilter', name }); },
                onRemove: (name) => { dispatch({ type: 'filter', name, condition: null }); edit((r) => removeFilter(r, name)); },
                onDrop: (drag, scope) => addFilterOn(drag.field, scope),
              } : undefined}
            />
          </SidePane>
        )}
        {editable && (
          <SidePane title="Visualizations" open={vizOpen} onToggle={() => setVizOpen((o) => !o)} className="odx-sidepane--build">
            <VisualizationsPane
              model={model} visual={visual} view={page && { project, page, state, dispatch, grouping }}
              onPickType={pickType} edit={edit} onDropOnWell={dropOnWell} dates={dates} simple={simple}
              tab={vizTab} onTab={setVizTab}
            />
          </SidePane>
        )}
        {editable && (
          <SidePane title="Data" open={dataOpen} onToggle={() => setDataOpen((o) => !o)} className="odx-sidepane--build">
            <DataPane
              model={model} visual={visual} onToggle={toggleField} onAddToRole={addToRole} onAddFilter={addFilterOn}
              onNewMeasure={(t) => newMeasure(t)} onEditMeasure={(m) => setMeasureDialog({ measure: m })}
              onExplainMeasure={(m) => setExplaining({ measure: m })}
              onDeleteMeasure={(m) => void deleteMeasure(m)}
            />
          </SidePane>
        )}
      </div>
      <StatusBar
        zoom={page && !offReport ? (
          <ZoomControl percent={scale * 100} onZoom={(p) => setZoom(p / 100)} onFit={() => setPageView('page')} />
        ) : undefined}
        left={exporting ? 'Exporting\u2026' : imp.status ? `${imp.status}\u2026` : updated ? 'Updated to the newest version' : onData ? (dataStatus ?? '') : onModel ? modelStatus : onSql ? `${project.model.tables.length} ${project.model.tables.length === 1 ? 'table' : 'tables'}` : page ? `Page ${pageIndex + 1} of ${pages.length}` : 'No pages'}
        right={offReport ? undefined : ds ? (visual ? `${describe(visual)} \u00b7 ${visual.width} \u00d7 ${visual.height} at ${visual.x}, ${visual.y}` : undefined) : visualTitle}
      />
      {imp.dialog}
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {ds && (
        <>
          <EnterDataDialog open={enterOpen} ds={ds} onClose={() => setEnterOpen(false)} onDone={showNewTable} />
          {updateOpen && (
            <UpdateDataDialog
              ds={ds} table={onData ? dataTable.current : undefined} onClose={() => setUpdateOpen(false)}
              onDone={(table, message) => {
                setUpdateOpen(false);
                refreshModel();
                if (onData) setReveal((r) => ({ table, seq: (r?.seq ?? 0) + 1 }));
                say('success', message);
              }}
            />
          )}
          <QuickMeasureDialog
            open={quickOpen} ds={ds} onClose={() => setQuickOpen(false)}
            onDone={(name, table) => { setQuickOpen(false); refreshModel(); say('success', `Measure ${name} created. Find it in the Data pane under ${table}.`); }}
          />
          <DefaultFormatsDialog open={formatsOpen} report={project.report} device={deviceGrouping} edit={editor.edit} onClose={() => setFormatsOpen(false)} />
          <ColumnFormatDialog target={columnFormat} report={project.report} model={model} grouping={grouping} edit={editor.edit} onClose={() => setColumnFormat(undefined)} />
          <ThemeDialog part={themePart} report={project.report} page={page} edit={editor.edit} onClose={() => setThemePart(undefined)} />
          <MergeDialog open={queryDialog === 'merge'} ds={ds} onClose={() => setQueryDialog(undefined)} onDone={showNewTable} />
          <AppendDialog open={queryDialog === 'append'} ds={ds} onClose={() => setQueryDialog(undefined)} onDone={showNewTable} />
        </>
      )}
      {ds && (
        <TemplateDialog
          template={TEMPLATES.find((t) => t.id === templateId)} model={model} engine={ds.engine}
          onCreate={(build) => { if (page) { edit((r) => build(r, page.name)); setView('report'); } }}
          onAddData={() => addPicker.current?.click()} onClose={() => setTemplateId(undefined)}
        />
      )}
      {ds && (
        <>
          <DateTableDialog
            open={dateDialog === 'table'} ds={ds} onClose={() => setDateDialog(undefined)}
            onDone={(table, notRelated) => {
              refreshModel();
              if (notRelated.length > 0) say('error', `Table ${table} made, but not related to every table. ${notRelated.join(' ')}`);
              else say('success', `Table ${table} made and related to your dates. Use its fields on axes and in slicers.`);
            }}
          />
          <MarkDateDialog open={dateDialog === 'mark'} ds={ds} onClose={() => setDateDialog(undefined)} onDone={(message) => { refreshModel(); say('success', message); }} />
          <FormulaDialog target={formulaDialog} model={model} onSubmit={makeFormula} onClose={() => setFormulaDialog(undefined)} />
          <TimeComparisonDialog
            open={dateDialog === 'compare'} ds={ds} onClose={() => setDateDialog(undefined)} onMakeDates={() => setDateDialog('table')}
            onDone={(added, problems) => {
              refreshModel();
              const made = `${added.length} measure${added.length === 1 ? '' : 's'} created: ${added.join(', ')}.`;
              say(problems.length > 0 ? 'error' : 'success', [made, ...problems].join(' '));
            }}
          />
        </>
      )}
      {explaining && (
        <ExplainDialog
          project={project} measure={explaining.measure} page={offReport ? undefined : page} visual={explaining.visual} state={state} grouping={grouping}
          onEdit={() => { setMeasureDialog({ measure: explaining.measure }); setExplaining(undefined); }} onClose={() => setExplaining(undefined)}
        />
      )}
      {ds && (
        <MeasureDialog
          open={measureDialog !== undefined} model={model} measure={measureDialog?.measure} table={measureDialog?.table}
          onSubmit={submitMeasure} onClose={() => setMeasureDialog(undefined)} currency={project.report.formats?.currency ?? deviceCurrency(navigator.language)}
        />
      )}
      <Dialog
        open={exporting === 'pdf' || exporting === 'html'} title={exporting === 'html' ? 'Exporting web page' : 'Exporting PDF'} onClose={noop} dismissible={false}
        actions={<Button onClick={() => abort.current?.abort()}>Cancel</Button>}
      >
        <div className="odx-row">
          <Spinner size={16} label="Exporting" />
          <span>
            {stagePage ? `Rendering page ${pages.indexOf(stagePage) + 1} of ${pages.length}: ${stagePage.displayName}` : 'Preparing\u2026'}
          </span>
        </div>
      </Dialog>
      {stagePage && (
        <ExportStage
          key={stagePage.name} project={project} page={stagePage} state={stageState ?? state} grouping={grouping}
          tracker={stageTracker} onReady={onStageReady}
        />
      )}
      {onHome && <UpdateNotice onHome={() => void goHome()} />}
    </div>
  );
}
