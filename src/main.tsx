import './ui/styles/tokens.css';
import './ui/styles/app.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { applySavedTheme } from './ui/kit';

applySavedTheme();
createRoot(document.getElementById('root')!).render(<App />);
// Keeps the engine on this device between visits (not while developing, where files change under the same name).
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => {});
