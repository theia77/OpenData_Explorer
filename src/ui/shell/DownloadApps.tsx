import { Download } from '../icons';
import { isInstalledApp } from '../../app/install';

/** Always the newest published release: the Windows and Android programs. */
const DOWNLOADS = 'https://github.com/theia77/OpenData_Explorer/releases/latest';

/** Leads visitors of the website to the programs; not shown inside an installed app. */
export function DownloadApps() {
  if (isInstalledApp()) return null;
  return (
    <a className="odx-btn odx-btn--subtle" href={DOWNLOADS} target="_blank" rel="noreferrer" aria-label="Download the apps" title="Get the Windows and Android apps">
      <Download size={16} aria-hidden="true" />
      <span className="odx-hide-narrow">Download the apps</span>
    </a>
  );
}
