import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  ChevronRight, FileArchive, FileChartColumn, FileInput, FilePlus2, FileSpreadsheet, FileText, FolderOpen, House, LockKeyhole, Upload,
} from './icons';
import { pickerTypes } from '../app/native';
import { openFolderWithPicker, openPbixWithPicker, rememberedResolver } from '../app/fileAccess';
import { formatGb, loadPbixProject, loadProject, type LoadedProject } from '../app/loadProject';
import { findPbipProjectsDetailed, type PbipProject, type SkippedProject } from '../project/pbip';
import type { ProjectFiles } from '../project/files';
import type { Engine } from '../engine/engine';
import { openPbix, PBIX_LEGACY_MESSAGE } from '../project/pbix';
import { Banner, confirmDialog, Spinner } from './kit';
import { AppHeader } from './shell/AppHeader';
import { AccountReports } from './account/AccountReports';
import { useAccount } from './account/context';
import { openReport as downloadReport, type ReportRow, type Role } from '../sync/reports';
import { LocateFileDialog } from './LocateFileDialog';
import { useImport } from './data/ImportFlow';
import { createDataset } from '../data/dataset';
import { startWithDeviceFormats } from '../data/formats';
import { datasetProject } from '../data/workspace';
import { openOdx } from '../data/odx';
import { receiveFiles } from '../app/incoming';
import { isInstalledApp } from '../app/install';
import { Story, StoryCue } from './story/Story';
import { AppVersion, UpdateBanner } from './shell/AppUpdate';
import { RecoverBanner } from './RecoverBanner';
import { readCopy, type RecoveryCopy } from '../app/recovery';
import type { DirHandle } from '../app/pbipWrite';
import { duplicateNames, snapshotPages } from '../project/pbipSave';

interface Props {
  /** Creates a fresh engine for each opened project. */
  createEngine: () => Promise<Engine>;
  onLoaded: (loaded: LoadedProject) => void;
}

/** Thrown when the user declines a large load: the open stops quietly, with no error shown. */
class LoadCancelled extends Error {}

const isAbort = (e: unknown) => e instanceof LoadCancelled || (e instanceof DOMException && e.name === 'AbortError');

/** A way to open something that already exists, as a row on the Open page. */
function OpenOption({ icon, title, description, disabled, onClick }: {
  icon: ReactNode; title: string; description: string; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="odx-option" onClick={onClick} disabled={disabled}>
      <span className="odx-option__icon" aria-hidden="true">{icon}</span>
      <span className="odx-option__text">
        <span className="odx-option__title">{title}</span>
        <span className="odx-option__desc">{description}</span>
      </span>
      <ChevronRight className="odx-option__chevron" size={16} aria-hidden="true" />
    </button>
  );
}

/** A way to start, as a tile on the Home page. */
function Tile({ icon, tone, title, note, disabled, onClick }: {
  icon: ReactNode; tone: 'report' | 'data' | 'file'; title: string; note: string; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="odx-tile" onClick={onClick} disabled={disabled}>
      <span className={`odx-tile__icon odx-tile__icon--${tone}`} aria-hidden="true">{icon}</span>
      <span className="odx-tile__title">{title}</span>
      <span className="odx-tile__note">{note}</span>
    </button>
  );
}

/**
 * A project whose layout can be saved back keeps its folder. It cannot when the browser gives no write access, or
 * two visuals share a name (edits find visuals by name).
 */
async function withFolder(loaded: LoadedProject, files: ProjectFiles, handle: DirHandle | undefined): Promise<LoadedProject> {
  if (!handle) return loaded;
  const twice = duplicateNames(loaded.report);
  if (twice.length > 0) {
    const issue = { where: 'layout editing', reason: `off, because visuals share a name: ${twice.join(', ')}` };
    return { ...loaded, issues: [...loaded.issues, issue] };
  }
  const reportDir = loaded.project.reportDir;
  const original = await snapshotPages(files, reportDir);
  const report = loaded.report;
  return { ...loaded, folder: { report, opened: report, original, disk: new Map(original), reportDir, handle } };
}

/** iPhones have saved reports as "name.odx.zip". */
const REPORT_ENDING = /\.odx(\.zip)?$/i;
const isReportFile = (f: File) => REPORT_ENDING.test(f.name);

/**
 * The start page, laid out like Power BI Desktop's: Home offers a blank report, a data file or something that exists;
 * Open lists what can be opened.
 */
export function OpenScreen({ createEngine, onLoaded }: Props) {
  const [files, setFiles] = useState<ProjectFiles | null>(null);
  /** The chosen folder, where the browser lets us write into it. */
  const folderHandle = useRef<DirHandle>();
  const [projects, setProjects] = useState<PbipProject[]>([]);
  const [skipped, setSkipped] = useState<SkippedProject[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(false);
  const imp = useImport(createEngine);
  const account = useAccount();
  const [section, setSection] = useState<'home' | 'open'>('home');
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const reportPicker = useRef<HTMLInputElement>(null);
  const csvPicker = useRef<HTMLInputElement>(null);
  const excelPicker = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLButtonElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const [refocus, setRefocus] = useState(false);
  const busy = status !== '' || imp.status !== '';
  /** The tour is for visitors of the website, not for someone who has the app. */
  const [tour] = useState(() => !isInstalledApp());
  // After an import that added nothing, the busy drop zone was disabled and focus fell to <body>: put it back once enabled.
  useEffect(() => {
    if (refocus && !busy) {
      dropZone.current?.focus();
      setRefocus(false);
    }
  }, [refocus, busy]);

  // A file can be opened from the tour, further down than where a problem is told.
  // The projects to choose from are under everything else, often below the edge of the window.
  useEffect(() => { if (projects.length > 0) list.current?.scrollIntoView?.({ block: 'nearest' }); }, [projects]);
  useEffect(() => { if (error || imp.error) problem.current?.scrollIntoView?.({ block: 'nearest' }); }, [error, imp.error]);

  const reset = () => {
    setError('');
    imp.clearError();
    setLegacy(false);
  };

  const openReport = async (file: File) => {
    // Busy before anything is read, so a second click cannot open it twice.
    setStatus('Reading the report file');
    try {
      const { ds, view } = await openOdx(new Uint8Array(await file.arrayBuffer()), createEngine, setStatus);
      onLoaded({ ...datasetProject(ds, file.name.replace(REPORT_ENDING, '') || file.name), saved: view });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const recover = async (copy: RecoveryCopy) => {
    if (busy) return;
    reset();
    setStatus('Reading the recovery copy');
    try {
      const { ds, view } = await openOdx(await readCopy(copy), createEngine, setStatus);
      onLoaded({ ...datasetProject(ds, copy.name), saved: view, recovered: copy.id, ...(copy.cloud ? { cloud: copy.cloud } : {}) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const openFromAccount = async (row: ReportRow, role?: Role) => {
    const userId = account?.user?.id;
    if (busy || !account || !userId) return;
    reset();
    setStatus('Downloading the report');
    try {
      const bytes = await downloadReport(await account.backend(), row);
      const { ds, view } = await openOdx(bytes, createEngine, setStatus);
      const cloud = { id: row.id, version: row.version, userId, name: row.name, ...(role ? { role } : {}) };
      onLoaded({ ...datasetProject(ds, row.name), saved: view, cloud });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const importFiles = async (list: File[]) => {
    if (busy || list.length === 0) return;
    reset();
    if (list.some(isReportFile)) {
      if (list.length === 1) await openReport(list[0]);
      else setError('Open a saved report on its own, not together with other files.');
      return;
    }
    const done = await imp.run(list);
    if (!done) {
      setRefocus(true);
      return;
    }
    // Named after the first file that contributed a table (a sheet's source is "<file>, sheet <name>").
    const src = done.added[0].source;
    const first = list.find((f) => src === f.name || src.startsWith(`${f.name}, sheet `)) ?? list[0];
    onLoaded(datasetProject(done.dataset, first.name.replace(/\.[^.]*$/, '') || first.name));
  };

  // Files opened with the installed app, or shared to it.
  const incoming = useRef(importFiles);
  incoming.current = importFiles;
  useEffect(() => receiveFiles((list) => void incoming.current(list)), []);

  /** A report with no tables yet: data is added from its ribbon. */
  const startBlank = async () => {
    if (busy) return;
    reset();
    setStatus('Starting the engine');
    try {
      onLoaded(datasetProject(startWithDeviceFormats(createDataset(await createEngine())), 'Untitled'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (busy) return;
      dragDepth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // never let the browser navigate to a dropped file
      dragDepth.current = 0;
      setDragging(false);
      if (busy) return;
      void importFiles(Array.from(e.dataTransfer.files));
    },
  };

  const choose = async () => {
    reset();
    try {
      const { files: f, handle } = await openFolderWithPicker();
      folderHandle.current = handle as unknown as DirHandle | undefined;
      const found = await findPbipProjectsDetailed(f);
      setFiles(f);
      setProjects(found.projects);
      setSkipped(found.skipped);
      if (found.projects.length === 0 && found.skipped.length === 0) setError('No .pbip project found in this folder');
      // Nothing to choose: open it. The list stays, to try again if that fails.
      if (found.projects.length === 1 && found.skipped.length === 0) await open(found.projects[0], f);
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    }
  };

  const choosePbix = async () => {
    reset();
    try {
      const { name, bytes } = await openPbixWithPicker();
      setStatus('Reading report');
      const opened = await openPbix(bytes);
      if ('legacy' in opened) {
        setLegacy(true);
        return;
      }
      onLoaded(await loadPbixProject(opened.files, name));
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const open = async (project: PbipProject, from = files) => {
    if (!from || busy) return;
    reset();
    // Busy before the engine starts, so a second click cannot open the project twice.
    setStatus('Starting the engine');
    try {
      // loadProject closes the engine when the open fails or is cancelled.
      const loaded = await loadProject(from, project, await createEngine(), rememberedResolver(), setStatus, {
        confirmLarge: async (bytes) => {
          const ok = await confirmDialog(`This data is ${formatGb(bytes)} GB and may exceed browser memory. Continue?`, {
            title: 'Large data',
            confirmLabel: 'Continue',
          });
          if (!ok) throw new LoadCancelled('Cancelled');
          return true;
        },
      });
      onLoaded(await withFolder(loaded, from, folderHandle.current));
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  return (
    <div className="odx-landing open-screen" {...dragHandlers}>
      <AppHeader title="OpenData Explorer" />
      <div className="odx-start">
        <nav className="odx-start__rail" aria-label="Start">
          {([['home', 'Home', House], ['open', 'Open', FolderOpen]] as const).map(([id, label, Icon]) => (
            <button
              key={id} type="button" className="odx-start__navitem" aria-current={section === id ? 'page' : undefined}
              onClick={() => setSection(id)}
            >
              <Icon size={24} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      <main className="odx-landing__main">
        <div className="odx-landing__column">
          <UpdateBanner />
          <RecoverBanner busy={busy} onRecover={(copy) => void recover(copy)} />
          {section === 'home' ? (
            <>
              <div className="odx-start__top">
                <h1 className="odx-start__title">Select a data source or start with a blank report</h1>
                {tour && <StoryCue />}
              </div>
              <div className="odx-tiles">
                <Tile icon={<FilePlus2 size={32} />} tone="report" title="Blank report" note="Start empty" disabled={busy} onClick={startBlank} />
                <Tile icon={<FileSpreadsheet size={32} />} tone="data" title="Excel workbook" note=".xlsx" disabled={busy} onClick={() => excelPicker.current?.click()} />
                <Tile icon={<FileText size={32} />} tone="data" title="CSV file" note=".csv" disabled={busy} onClick={() => csvPicker.current?.click()} />
                <Tile icon={<FileArchive size={32} />} tone="file" title="Open a saved report" note=".odx, editable" disabled={busy} onClick={() => reportPicker.current?.click()} />
                <Tile icon={<FileInput size={32} />} tone="report" title="Open a .pbix file" note="Layout only" disabled={busy} onClick={choosePbix} />
                <Tile icon={<FolderOpen size={32} />} tone="report" title="Open a project folder" note=".pbip, move visuals" disabled={busy} onClick={choose} />
              </div>
              <button
                ref={dropZone} type="button" className={dragging ? 'odx-drop odx-drop--active' : 'odx-drop'}
                onClick={() => picker.current?.click()} disabled={busy} aria-label="Import a CSV or Excel file"
                aria-describedby="odx-drop-hint"
              >
                <span className="odx-drop__icon" aria-hidden="true"><Upload size={20} strokeWidth={2} /></span>
                <span className="odx-drop__title">Drop a CSV or Excel file here</span>
                <span id="odx-drop-hint" className="odx-drop__hint">Or choose several at once. Each file or sheet becomes a table.</span>
              </button>
              <AccountReports busy={busy} onOpen={(row, role) => void openFromAccount(row, role)} />
            </>
          ) : (
            <>
              <h1 className="odx-start__title">Open</h1>
              <div className="odx-landing__options">
                <OpenOption
                  icon={<FileArchive size={18} />}
                  title="Open a saved report"
                  description="An .odx file saved here: data and report. You can edit it."
                  disabled={busy}
                  onClick={() => reportPicker.current?.click()}
                />
                <OpenOption
                  icon={<FileInput size={18} />}
                  title="Open a .pbix file"
                  description="Shows the report layout only. The data inside a .pbix can't be read here."
                  disabled={busy}
                  onClick={choosePbix}
                />
                <OpenOption
                  icon={<FolderOpen size={18} />}
                  title="Open a project folder"
                  description="A folder with a .pbip project and its data. Move, resize or delete visuals and save them back."
                  disabled={busy}
                  onClick={choose}
                />
              </div>
            </>
          )}

          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={pickerTypes('.csv,.xlsx')}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void importFiles(picked);
            }}
          />

          {([[csvPicker, '.csv'], [excelPicker, '.xlsx']] as const).map(([ref, accept]) => (
            <input
              key={accept} ref={ref} type="file" hidden multiple accept={pickerTypes(accept)}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                void importFiles(picked);
              }}
            />
          ))}

          <input
            ref={reportPicker}
            type="file"
            hidden
            accept={pickerTypes('.odx,.zip')}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void importFiles(picked);
            }}
          />

          {projects.length > 0 && (
            <section ref={list} className="odx-landing__section" aria-labelledby="odx-projects-title">
              <h2 id="odx-projects-title" className="odx-landing__subtitle">Choose a project</h2>
              <ul className="odx-projects">
                {projects.map((p) => (
                  <li key={p.pbipPath}>
                    <button type="button" className="odx-project" onClick={() => open(p)} disabled={busy}>
                      <FileChartColumn className="odx-project__icon" size={20} aria-hidden="true" />
                      <span className="odx-project__text">
                        <span className="odx-project__name">{p.name}</span>
                        <span className="odx-project__path" title={p.pbipPath}>{p.pbipPath}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {skipped.length > 0 && (
            <Banner tone="warning" title="Some projects in this folder can't be opened">
              <ul className="odx-landing__skipped">
                {skipped.map((s) => (
                  <li key={s.pbipPath} className="open-skipped"><strong>{s.pbipPath}</strong>: {s.reason}</li>
                ))}
              </ul>
            </Banner>
          )}

          {legacy && (
            <div className="open-legacy">
              <Banner tone="warning" title="This .pbix file can't be opened" onDismiss={() => setLegacy(false)}>
                {PBIX_LEGACY_MESSAGE}
              </Banner>
            </div>
          )}

          {(status || imp.status) && (
            <div className="odx-landing__status">
              <Spinner size={16} label={status || imp.status} />
              <span role="status">{status || imp.status}…</span>
            </div>
          )}

          {(error || imp.error) && (
            <div ref={problem} className="open-error">
              <Banner tone="error" onDismiss={() => { setError(''); imp.clearError(); }}>{error || imp.error}</Banner>
            </div>
          )}
        </div>
        {tour && section === 'home' && <Story ask={account?.ask !== undefined} busy={busy} onOpen={() => picker.current?.click()} />}
      </main>
      </div>
      <footer className="odx-landing__footer">
        <LockKeyhole size={14} aria-hidden="true" />
        <span>
          {account
            ? 'Runs on your device. Nothing is uploaded unless you sign in and choose Save to account. Ask AI sends your question and column names.'
            : 'Runs entirely on your device. Your files are never uploaded.'}
        </span>
        <a href="./welcome.html">What this app does</a>
        <a href="./privacy.html">Privacy</a>
        <AppVersion />
      </footer>
      <LocateFileDialog />
      {imp.dialog}
      {dragging && (
        <div className="odx-dropzone" aria-hidden="true">
          <div className="odx-dropzone__box">
            <Upload size={32} aria-hidden="true" />
            <span>Drop .xlsx or .csv files to import, or a saved .odx report</span>
          </div>
        </div>
      )}
    </div>
  );
}
