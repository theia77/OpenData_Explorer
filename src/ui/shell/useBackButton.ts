import { useEffect, useRef } from 'react';
import { isInstalledApp } from '../../app/install';

const REPORT = { odx: 'report' };

/**
 * In the installed app, Back (Android's button or gesture) leaves the report through `leave`, which may ask first.
 * Without this it would close the app and lose unsaved work. Pass undefined where there is nothing to go back to.
 */
export function useBackButton(leave: (() => Promise<void>) | undefined): void {
  const latest = useRef(leave);
  latest.current = leave;
  const on = leave !== undefined;
  useEffect(() => {
    if (!on || !isInstalledApp()) return undefined;
    // An entry for Back to use up. One may be left from the report opened before.
    const arm = () => { if (window.history.state?.odx !== REPORT.odx) window.history.pushState(REPORT, ''); };
    let asking = false;
    const back = () => {
      arm();
      if (asking) return;
      asking = true;
      void latest.current?.().finally(() => { asking = false; });
    };
    arm();
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [on]);
}
