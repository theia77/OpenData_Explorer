import { useEffect, useRef, useState } from 'react';
import { setLocateHandler, type LocatedFile } from '../app/fileAccess';
import type { FileNeed } from '../m/toSql';

interface Pending { need: FileNeed; project: string; done: (f: LocatedFile | null) => void }
type OpenPicker = (o?: object) => Promise<{ getFile(): Promise<File> }[]>;

/** Mount once. Asks the user to find a data file the project refers to by an absolute path on another machine. */
export function LocateFileDialog() {
  const [pending, setPending] = useState<Pending | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocateHandler((need, project) => new Promise((done) => setPending({ need, project, done })));
    return () => setLocateHandler(undefined);
  }, []);

  if (!pending) return null;
  const finish = (f: LocatedFile | null) => {
    pending.done(f);
    setPending(null);
  };
  const browse = async () => {
    const open = (window as unknown as { showOpenFilePicker?: OpenPicker }).showOpenFilePicker;
    if (!open) return input.current?.click();
    try {
      const [handle] = await open();
      finish({ file: await handle.getFile(), handle: handle as unknown as LocatedFile['handle'] });
    } catch {
      /* picker cancelled: keep the dialog open */
    }
  };
  return (
    <div className="locate-backdrop" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center' }}>
      <div className="locate-dialog" style={{ background: '#fff', color: '#000', padding: 16, maxWidth: 480 }} role="dialog" aria-modal="true" aria-labelledby="locate-title">
        <h2 id="locate-title">Locate data file</h2>
        <p>The report "{pending.project}" reads this file, which was not found in the opened folder:</p>
        <p><code>{pending.need.originalPath}</code></p>
        <input
          ref={input}
          type="file"
          hidden
          onChange={(e) => e.target.files?.[0] && finish({ file: e.target.files[0] })}
        />
        <button onClick={browse}>Locate file…</button>{' '}
        <button onClick={() => finish(null)}>Skip (show without this data)</button>
      </div>
    </div>
  );
}
