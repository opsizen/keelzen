import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/parts.css';
import './styles/shell.css';
import { applyTheme } from './lib/theme';
import { App } from './App';

applyTheme();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
