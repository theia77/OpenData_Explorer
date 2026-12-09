import { useRef, useState } from 'react';
import type { LoadedProject } from '../app/loadProject';
import { createBrowserEngine } from '../engine/browser';
import { defaultGrouping } from '../format/format';
import { OpenScreen } from './OpenScreen';
import { ReportView } from './ReportView';

/** Open screen until a project has loaded, then the report; "Open another" goes back. */
export function App() {
  const [loaded, setLoaded] = useState<LoadedProject | null>(null);
  const current = useRef<LoadedProject | null>(null);
  const grouping = defaultGrouping(navigator.language);
  // A project replaced by another, or left for the open screen, releases its engine (worker and database).
  const replace = (next: LoadedProject | null) => {
    const prev = current.current;
    current.current = next;
    if (prev && prev.engine !== next?.engine) void prev.engine.close().catch(() => {});
    setLoaded(next);
  };
  if (!loaded) return <OpenScreen createEngine={createBrowserEngine} onLoaded={replace} />;
  return <ReportView project={loaded} grouping={grouping} onHome={() => replace(null)} onProjectChange={replace} />;
}
