// Entry point: mounts the React app. Everything else hangs off <App />.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getEngine, useSynth } from './store';
import '@fontsource-variable/inter';
import './styles.css';

// Handy from the browser console while developing: __patchwork.useSynth.getState().
// Dev-only, so the stores are not exposed on the global object in the production bundle.
if (import.meta.env.DEV) {
  (window as unknown as { __patchwork: unknown }).__patchwork = { useSynth, getEngine };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
