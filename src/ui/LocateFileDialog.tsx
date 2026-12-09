import { useEffect, useRef, useState } from 'react';
import { FolderSearch } from 'lucide-react';
import { setLocateHandler, type LocatedFile } from '../app/fileAccess';
import type { FileNeed } from '../m/toSql';
import { Button, Dialog } from './kit';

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

  const finish = (f: LocatedFile | null) => {
    pending?.done(f);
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
    <>
      {/* Outside the dialog, so the dialog's first focusable control is a button. */}
      <input
        ref={input}
        type="file"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // the same file can be chosen again next time
          if (file) finish({ file });
        }}
      />
      <Dialog
        open={pending !== null}
        title="Locate data file"
        onClose={() => finish(null)}
        actions={
          <>
            <Button onClick={() => finish(null)}>Skip (show without this data)</Button>
            <Button variant="primary" icon={<FolderSearch size={16} aria-hidden="true" />} onClick={browse}>Locate file…</Button>
          </>
        }
      >
        {pending && (
          <div className="odx-stack">
            <p className="odx-locate__text">The report "{pending.project}" reads this file, which was not found in the opened folder:</p>
            <code className="odx-locate__path">{pending.need.originalPath}</code>
          </div>
        )}
      </Dialog>
    </>
  );
}
