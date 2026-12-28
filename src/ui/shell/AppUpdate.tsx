import { useEffect, useSyncExternalStore } from 'react';
import { isAndroidApp, isNative, openInBrowser } from '../../app/native';
import {
  checkForUpdate, downloadUpdate, installUpdate, laterUpdate, RELEASES, startPageOpened, updateState, watchUpdate,
} from '../../app/update';
import { Banner, Button } from '../kit';

const useUpdate = () => useSyncExternalStore(watchUpdate, updateState);

/** At the top of the start page in the Windows and Android apps, when there is a newer version. */
export function UpdateBanner() {
  useEffect(startPageOpened, []);
  return <UpdateMessage />;
}

/** The same in a corner of an open report. It is installed on the start page, so that no work is lost. */
export function UpdateNotice({ onHome }: { onHome: () => void }) {
  const s = useUpdate();
  if (!('next' in s)) return null;
  return <div className="odx-update__notice"><UpdateMessage onHome={onHome} /></div>;
}

/** `onHome`: a report is open, and this leaves it. */
function UpdateMessage({ onHome }: { onHome?: () => void }) {
  const s = useUpdate();
  if (s.step === 'offered') {
    return (
      <Banner tone="info" title={`Version ${s.next} is available`}>
        <p className="odx-update__text">
          You have {s.version}. Your reports stay as they are.
          {onHome ? ' You can keep working while it downloads.' : isAndroidApp() ? '' : ' The app closes and opens again by itself.'}
        </p>
        <div className="odx-update__actions">
          <Button variant="primary" onClick={() => void downloadUpdate()}>Update</Button>
          <Button onClick={laterUpdate}>Later</Button>
        </div>
      </Banner>
    );
  }
  if (s.step === 'downloading') {
    return (
      <Banner tone="info" title={`Downloading version ${s.next}`}>
        <progress className="odx-update__progress" aria-label="Download" max={100} value={s.percent} />
      </Banner>
    );
  }
  if (s.step === 'ready') {
    return (
      <Banner tone="info" title={`Version ${s.next} is downloaded`}>
        <p className="odx-update__text">
          {onHome ? 'You can install it on the start page, when you are done here.' : isAndroidApp()
            ? 'Android asks before it installs. If it says this app may not install apps, allow it in the settings it shows.'
            : 'The app closes, installs it and opens again.'}
        </p>
        <div className="odx-update__actions">
          {onHome
            ? <Button variant="primary" onClick={onHome}>Go to the start page</Button>
            : <Button variant="primary" onClick={() => void installUpdate()}>Install</Button>}
          <Button onClick={laterUpdate}>Later</Button>
        </div>
      </Banner>
    );
  }
  if (s.step === 'failed') {
    return (
      <Banner tone="error" title={`Version ${s.next} could not be installed`} onDismiss={laterUpdate}>
        <p className="odx-update__text">Check your connection and try again, or download it in your browser and open the file.</p>
        <div className="odx-update__actions">
          <Button variant="primary" onClick={() => void downloadUpdate()}>Try again</Button>
          <Button onClick={() => void openInBrowser(RELEASES).catch(() => {})}>Open the download page</Button>
        </div>
      </Banner>
    );
  }
  return null;
}

/** In the start page's footer: which version this is, and a way to ask for a newer one. */
export function AppVersion() {
  const s = useUpdate();
  if (!isNative() || !s.version) return null;
  const waiting = s.step === 'checking' && s.asked === true;
  const note = waiting ? 'Checking\u2026' : s.step === 'newest' ? 'You have the newest version.' : s.step === 'unknown' ? "Couldn't check. Are you connected?" : '';
  return (
    <span className="odx-update__version">
      Version {s.version}
      <button type="button" className="odx-update__check" disabled={waiting || s.step === 'downloading'} onClick={() => void checkForUpdate()}>
        Check for updates
      </button>
      <span role="status">{note}</span>
    </span>
  );
}
