import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getEngine, useSynth } from './store';
import './styles.css';

// Handy from the browser console while developing: __patchwork.useSynth.getState()
if (import.meta.env.DEV) {
  (window as unknown as { __patchwork: unknown }).__patchwork = { useSynth, getEngine };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
