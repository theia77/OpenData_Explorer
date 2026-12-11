import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  ChartColumnBig, ChevronRight, DatabaseZap, FileArchive, FileChartColumn, FileInput, FileSpreadsheet, FolderOpen, LockKeyhole, Upload, Wand2,
} from 'lucide-react';
import { openFolderWithPicker, openPbixWithPicker, rememberedResolver } from '../app/fileAccess';
import { formatGb, loadPbixProject, loadProject, type LoadedProject } from '../app/loadProject';
import { findPbipProjectsDetailed, type PbipProject, type SkippedProject } from '../project/pbip';
import type { ProjectFiles } from '../project/files';
import type { Engine } from '../engine/engine';
import { openPbix, PBIX_LEGACY_MESSAGE } from '../project/pbix';
import { Banner, confirmDialog, Spinner } from './kit';
import { AppHeader } from './shell/AppHeader';
import { LocateFileDialog } from './LocateFileDialog';
import { useImport } from './data/ImportFlow';
import { datasetProject } from '../data/workspace';
import { openOdx } from '../data/odx';

interface Props {
  /** Creates a fresh engine for each opened project. */
  createEngine: () => Promise<Engine>;
  onLoaded: (loaded: LoadedProject) => void;
}

/** Thrown when the user declines a large load: the open stops quietly, with no error shown. */
class LoadCancelled extends Error {}

const isAbort = (e: unknown) => e instanceof LoadCancelled || (e instanceof DOMException && e.name === 'AbortError');

/** A secondary way in: an existing Power BI project. */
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

const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <FileSpreadsheet size={18} />, title: 'Import', text: 'CSV files and Excel sheets become tables, read right here in your browser.' },
  { icon: <Wand2 size={18} />, title: 'Shape', text: 'Rename, retype and remove columns. Every change is a step you can undo.' },
  { icon: <ChartColumnBig size={18} />, title: 'Build visuals', text: 'Cards, charts, tables and slicers on a report canvas you lay out.' },
  { icon: <DatabaseZap size={18} />, title: 'Query with SQL', text: 'Ask questions in SQL and keep the answers as new tables.' },
];

const isReportFile = (f: File) => f.name.toLowerCase().endsWith('.odx');

/** The landing page: import CSV or Excel files (the main way in), or open a saved report, a Power BI project folder or a .pbix file. */
export function OpenScreen({ createEngine, onLoaded }: Props) {
  const [files, setFiles] = useState<ProjectFiles | null>(null);
  const [projects, setProjects] = useState<PbipProject[]>([]);
  const [skipped, setSkipped] = useState<SkippedProject[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(false);
  const imp = useImport(createEngine);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const reportPicker = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState(false);
  const busy = status !== '' || imp.status !== '';
  // After an import that added nothing, the busy drop zone was disabled and focus fell to <body>: put it back once enabled.
  useEffect(() => {
    if (refocus && !busy) {
      dropZone.current?.focus();
      setRefocus(false);
    }
  }, [refocus, busy]);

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
      onLoaded({ ...datasetProject(ds, file.name.replace(/\.odx$/i, '') || file.name), saved: view });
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
      const { files: f } = await openFolderWithPicker();
      const found = await findPbipProjectsDetailed(f);
      setFiles(f);
      setProjects(found.projects);
      setSkipped(found.skipped);
      if (found.projects.length === 0 && found.skipped.length === 0) setError('No .pbip project found in this folder');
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

  const open = async (project: PbipProject) => {
    if (!files || busy) return;
    reset();
    // Busy before the engine starts, so a second click cannot open the project twice.
    setStatus('Starting the engine');
    try {
      // loadProject closes the engine when the open fails or is cancelled.
      const loaded = await loadProject(files, project, await createEngine(), rememberedResolver(), setStatus, {
        confirmLarge: async (bytes) => {
          const ok = await confirmDialog(`This data is ${formatGb(bytes)} GB and may exceed browser memory. Continue?`, {
            title: 'Large data',
            confirmLabel: 'Continue',
          });
          if (!ok) throw new LoadCancelled('Cancelled');
          return true;
        },
      });
      onLoaded(loaded);
    } catch (e) {
      if (!isAbort(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  return (
    <div className="odx-landing open-screen" {...dragHandlers}>
      <AppHeader title="OpenData Explorer" />
      <main className="odx-landing__main">
        <div className="odx-landing__column">
          <div className="odx-landing__top">
            <section className="odx-landing__hero" aria-labelledby="odx-landing-title">
              <p className="odx-landing__eyebrow"><span className="odx-landing__dot" aria-hidden="true" />Report builder for your own data</p>
              <h1 id="odx-landing-title" className="odx-landing__title">Turn spreadsheets into interactive reports</h1>
              <p className="odx-landing__lead">
                Import your data, shape it, build charts and query it with SQL, all in your browser.
              </p>
            </section>

            <button
              ref={dropZone} type="button" className={dragging ? 'odx-drop odx-drop--active' : 'odx-drop'}
              onClick={() => picker.current?.click()} disabled={busy} aria-label="Import a CSV or Excel file"
              aria-describedby="odx-drop-hint"
            >
              <span className="odx-drop__icon" aria-hidden="true"><Upload size={26} strokeWidth={2} /></span>
              <span className="odx-drop__title">Drop a CSV or Excel file here</span>
              <span className="odx-drop__or" aria-hidden="true">or</span>
              <span className="odx-drop__cta" aria-hidden="true">Choose files</span>
              <span id="odx-drop-hint" className="odx-drop__hint">.csv and .xlsx, several at once. Each file or sheet becomes a table.</span>
            </button>

            <section className="odx-landing__open" aria-labelledby="odx-open-title">
              <h2 id="odx-open-title" className="odx-landing__label">Or open a saved report or a Power BI project</h2>
              <div className="odx-landing__options">
                <OpenOption
                  icon={<FileArchive size={18} />}
                  title="Open a saved report"
                  description="An .odx file saved here: data and report."
                  disabled={busy}
                  onClick={() => reportPicker.current?.click()}
                />
                <OpenOption
                  icon={<FolderOpen size={18} />}
                  title="Open a project folder"
                  description="A folder with a .pbip project. Read-only."
                  disabled={busy}
                  onClick={choose}
                />
                <OpenOption
                  icon={<FileInput size={18} />}
                  title="Open a .pbix file"
                  description="Shows the report layout only."
                  disabled={busy}
                  onClick={choosePbix}
                />
              </div>
            </section>
          </div>

          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept=".csv,.xlsx"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void importFiles(picked);
            }}
          />

          <input
            ref={reportPicker}
            type="file"
            hidden
            accept=".odx"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              void importFiles(picked);
            }}
          />

          {projects.length > 0 && (
            <section className="odx-landing__section" aria-labelledby="odx-projects-title">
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
            <div className="open-error">
              <Banner tone="error" onDismiss={() => { setError(''); imp.clearError(); }}>{error || imp.error}</Banner>
            </div>
          )}

          <section className="odx-landing__features" aria-labelledby="odx-features-title">
            <h2 id="odx-features-title" className="odx-landing__label">What you can do</h2>
            <ul className="odx-features" aria-labelledby="odx-features-title">
              {FEATURES.map((f) => (
                <li key={f.title} className="odx-feature">
                  <span className="odx-feature__icon" aria-hidden="true">{f.icon}</span>
                  <h3 className="odx-feature__title">{f.title}</h3>
                  <p className="odx-feature__text">{f.text}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
      <footer className="odx-landing__footer">
        <LockKeyhole size={14} aria-hidden="true" />
        <span>Runs entirely in your browser. Your files are never uploaded.</span>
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
