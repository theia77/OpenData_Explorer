import { useEffect, useRef, useState, type DragEvent, type ReactNode, type Ref } from 'react';
import { FileChartColumn, FileInput, FileSpreadsheet, FolderOpen, Sparkles } from 'lucide-react';
import { openFolderWithPicker, openPbixWithPicker, rememberedResolver } from '../app/fileAccess';
import { formatGb, loadPbixProject, loadProject, type LoadedProject } from '../app/loadProject';
import { loadSampleProject } from '../app/sample';
import { findPbipProjectsDetailed, type PbipProject, type SkippedProject } from '../project/pbip';
import type { ProjectFiles } from '../project/files';
import type { Engine } from '../engine/engine';
import { openPbix, PBIX_LEGACY_MESSAGE } from '../project/pbix';
import { Banner, confirmDialog, Spinner } from './kit';
import { AppHeader, BrandMark } from './shell/AppHeader';
import { LocateFileDialog } from './LocateFileDialog';
import { useImport } from './data/ImportFlow';
import { datasetProject } from '../data/workspace';

interface Props {
  /** Creates a fresh engine for each opened project. */
  createEngine: () => Promise<Engine>;
  onLoaded: (loaded: LoadedProject) => void;
}

/** Thrown when the user declines a large load: the open stops quietly, with no error shown. */
class LoadCancelled extends Error {}

const isAbort = (e: unknown) => e instanceof LoadCancelled || (e instanceof DOMException && e.name === 'AbortError');

function ActionCard({ icon, title, description, primary, disabled, onClick, buttonRef }: {
  icon: ReactNode; title: string; description: string; primary?: boolean; disabled: boolean; onClick: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={buttonRef} type="button" className={primary ? 'odx-action odx-action--primary' : 'odx-action'} onClick={onClick} disabled={disabled}>
      <span className="odx-action__icon" aria-hidden="true">{icon}</span>
      <span className="odx-action__title">{title}</span>
      <span className="odx-action__desc">{description}</span>
    </button>
  );
}

/** The landing page: try the sample report, or open a project folder or a .pbix file. */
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
  const importCard = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState(false);
  const busy = status !== '' || imp.status !== '';
  // After an import that added nothing, the busy card was disabled and focus fell to <body>: put it back once enabled.
  useEffect(() => {
    if (refocus && !busy) {
      importCard.current?.focus();
      setRefocus(false);
    }
  }, [refocus, busy]);

  const reset = () => {
    setError('');
    imp.clearError();
    setLegacy(false);
  };

  const importFiles = async (list: File[]) => {
    if (busy || list.length === 0) return;
    reset();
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

  const trySample = async () => {
    if (busy) return;
    reset();
    setStatus('Downloading the sample report');
    try {
      onLoaded(await loadSampleProject(createEngine, setStatus));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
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
          <section className="odx-landing__hero">
            <BrandMark size={40} />
            <h1 className="odx-landing__title">Explore Power BI reports in your browser</h1>
            <p className="odx-landing__lead">
              Open a Power BI project and see its pages, charts and numbers. Your files stay on this computer; nothing is uploaded.
            </p>
          </section>

          <div className="odx-landing__actions">
            <ActionCard
              primary
              icon={<Sparkles size={20} />}
              title="Try the sample report"
              description="A flight delay report with sample data. Opens in seconds."
              disabled={busy}
              onClick={trySample}
            />
            <ActionCard
              icon={<FileSpreadsheet size={20} />}
              title="Import Excel or CSV"
              description="Start from your own .xlsx or .csv files."
              disabled={busy}
              buttonRef={importCard}
              onClick={() => picker.current?.click()}
            />
            <ActionCard
              icon={<FolderOpen size={20} />}
              title="Open a project folder"
              description="A folder containing a .pbip project."
              disabled={busy}
              onClick={choose}
            />
            <ActionCard
              icon={<FileInput size={20} />}
              title="Open a .pbix file"
              description="Shows the layout; data needs the .pbip format."
              disabled={busy}
              onClick={choosePbix}
            />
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
        </div>
      </main>
      <footer className="odx-landing__footer">Runs entirely in your browser. Your files are never uploaded.</footer>
      <LocateFileDialog />
      {imp.dialog}
      {dragging && (
        <div className="odx-dropzone" aria-hidden="true">
          <div className="odx-dropzone__box">Drop .xlsx or .csv files to import</div>
        </div>
      )}
    </div>
  );
}
