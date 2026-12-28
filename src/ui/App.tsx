import { useEffect, useRef, useState } from 'react';
import type { LoadedProject } from '../app/loadProject';
import { keepLooking } from '../app/update';
import { createBrowserEngine } from '../engine/browser';
import { warmEngine } from '../engine/warm';
import { defaultGrouping } from '../format/format';
import { AccountProvider } from './account/AccountProvider';
import { Guide } from './guide/Guide';
import { OpenScreen } from './OpenScreen';
import { ReportView } from './ReportView';

/** Started while the start page is up, so opening a file doesn't wait for the download. */
const engines = warmEngine(() => createBrowserEngine());

/** The start page until a project has loaded, then the project; Home goes back. */
export function App() {
  const [loaded, setLoaded] = useState<LoadedProject | null>(null);
  const current = useRef<LoadedProject | null>(null);
  /** Counts reloads, so a newer copy of a report starts with fresh view state. */
  const [generation, setGeneration] = useState(0);
  const grouping = defaultGrouping(navigator.language);
  // A project replaced by another, or left for the open screen, releases its engine (worker and database).
  const replace = (next: LoadedProject | null) => {
    const prev = current.current;
    current.current = next;
    if (prev && prev.engine !== next?.engine) void prev.engine.close().catch(() => {});
    setLoaded(next);
  };
  useEffect(keepLooking, []);
  const atStart = !loaded;
  useEffect(() => {
    // Not for someone who has asked their browser to save data.
    if (!atStart || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return undefined;
    const timer = setTimeout(engines.prepare, 300); // after the page has drawn
    return () => clearTimeout(timer);
  }, [atStart]);
  return (
    <AccountProvider>
      {loaded
        ? <ReportView
            key={generation} project={loaded} grouping={grouping} onHome={() => replace(null)} onProjectChange={replace}
            createEngine={engines.take} onReload={(next) => { setGeneration((g) => g + 1); replace(next); }}
          />
        : <OpenScreen createEngine={engines.take} onLoaded={replace} />}
      <Guide stage={!loaded ? 'start' : loaded.dataset ? 'build' : 'layout'} />
    </AccountProvider>
  );
}
