import { useState } from 'react';
import { openFolderWithPicker, openPbixWithPicker, rememberedResolver } from '../app/fileAccess';
import { formatGb, loadPbixProject, loadProject, type LoadedProject } from '../app/loadProject';
import { findPbipProjectsDetailed, type PbipProject, type SkippedProject } from '../project/pbip';
import type { ProjectFiles } from '../project/files';
import type { Engine } from '../engine/engine';
import { openPbix, PBIX_LEGACY_MESSAGE } from '../project/pbix';
import { LocateFileDialog } from './LocateFileDialog';

interface Props {
  /** Creates a fresh engine for each opened project. */
  createEngine: () => Promise<Engine>;
  onLoaded: (loaded: LoadedProject) => void;
}

export function OpenScreen({ createEngine, onLoaded }: Props) {
  const [files, setFiles] = useState<ProjectFiles | null>(null);
  const [projects, setProjects] = useState<PbipProject[]>([]);
  const [skipped, setSkipped] = useState<SkippedProject[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState(false);
  const busy = status !== '';

  const choose = async () => {
    setError('');
    setLegacy(false);
    try {
      const { files: f } = await openFolderWithPicker();
      const found = await findPbipProjectsDetailed(f);
      setFiles(f);
      setProjects(found.projects);
      setSkipped(found.skipped);
      if (found.projects.length === 0 && found.skipped.length === 0) setError('No .pbip project found in this folder');
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : String(e));
    }
  };

  const choosePbix = async () => {
    setError('');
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
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  const open = async (project: PbipProject) => {
    if (!files || busy) return;
    setError('');
    // Busy before the engine starts, so a second click cannot open the project twice.
    setStatus('Starting the engine');
    try {
      // loadProject closes the engine when the open fails.
      const loaded = await loadProject(files, project, await createEngine(), rememberedResolver(), setStatus, {
        confirmLarge: async (bytes) =>
          window.confirm(`This data is ${formatGb(bytes)} GB and may exceed browser memory. Continue?`),
      });
      onLoaded(loaded);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus('');
    }
  };

  if (legacy) {
    return (
      <main className="open-screen">
        <h1>OpenData Explorer</h1>
        <p role="alert" className="open-legacy">{PBIX_LEGACY_MESSAGE}</p>
        <button onClick={() => setLegacy(false)}>Back</button>
      </main>
    );
  }

  return (
    <main className="open-screen">
      <h1>OpenData Explorer</h1>
      <button onClick={choose} disabled={busy}>Open project folder…</button>
      <button onClick={choosePbix} disabled={busy}>Open .pbix file</button>
      {projects.map((p) => (
        <p key={p.pbipPath}><button onClick={() => open(p)} disabled={busy}>{p.name}</button> <small>{p.pbipPath}</small></p>
      ))}
      {skipped.map((s) => (
        <p key={s.pbipPath} className="open-skipped"><strong>{s.pbipPath}</strong>: {s.reason}</p>
      ))}
      {status && <p role="status">{status}…</p>}
      {error && <p role="alert" className="open-error">{error}</p>}
      <LocateFileDialog />
    </main>
  );
}
