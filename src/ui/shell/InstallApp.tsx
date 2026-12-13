import { MonitorSmartphone } from 'lucide-react';
import { useInstall } from '../../app/install';

/** Puts the app on this phone or laptop. Shown only where the browser can do that and it isn't done yet. */
export function InstallApp() {
  const install = useInstall();
  if (!install) return null;
  return (
    <button type="button" className="odx-btn odx-btn--subtle" onClick={install} aria-label="Install app" title="Install as an app on this device">
      <MonitorSmartphone size={16} aria-hidden="true" />
      <span className="odx-hide-narrow">Install app</span>
    </button>
  );
}
