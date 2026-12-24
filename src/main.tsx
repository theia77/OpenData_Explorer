import './ui/styles/tokens.css';
import './ui/styles/app.css';
import { createRoot } from 'react-dom/client';
import { isInstalledApp, watchInstall } from './app/install';
import { isNative } from './app/native';
import { keepOffline } from './app/offline';
import { App } from './ui/App';
import { applySavedTheme } from './ui/kit';

const offline = () => void keepOffline().catch(() => {}); // no connection, or a full disk: tried again at the next start
applySavedTheme();
watchInstall(offline);
createRoot(document.getElementById('root')!).render(<App />);
// Keeps the engine on this device between visits (not while developing, where files change under the same name,
// nor in the Windows and Android apps, which carry every part).
if (import.meta.env.PROD && !isNative() && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (isInstalledApp()) {
    void navigator.storage?.persist?.().catch(() => {});
    setTimeout(offline, 5000); // after the start, which needs the same connection
  }
}
