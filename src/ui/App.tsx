import { useState } from 'react';
import type { LoadedProject } from '../app/loadProject';
import { createBrowserEngine } from '../engine/browser';
import { defaultGrouping } from '../format/format';
import { OpenScreen } from './OpenScreen';
import { ReportView } from './ReportView';

/** Open screen until a project has loaded, then the report. */
export function App() {
  const [loaded, setLoaded] = useState<LoadedProject | null>(null);
  const grouping = defaultGrouping(navigator.language);
  if (!loaded) return <OpenScreen createEngine={createBrowserEngine} onLoaded={setLoaded} />;
  return <ReportView project={loaded} grouping={grouping} />;
}
