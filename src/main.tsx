import './ui/styles/tokens.css';
import './ui/styles/app.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { applySavedTheme } from './ui/kit';

applySavedTheme();
createRoot(document.getElementById('root')!).render(<App />);
