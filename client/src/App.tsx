import { useEffect, useState } from 'react';
import { AuthDialog } from './components/AuthDialog';
import { Canvas } from './components/Canvas';
import { Library } from './components/Library';
import { Palette } from './components/Palette';
import { TopBar } from './components/TopBar';
import { useAuth } from './authStore';
import { useSynth } from './store';

function Toast() {
  const notice = useSynth((s) => s.notice);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!notice) return;
    setShown(true);
    const t = setTimeout(() => setShown(false), notice.kind === 'error' ? 5000 : 2500);
    return () => clearTimeout(t);
  }, [notice]);

  if (!notice || !shown) return null;
  return (
    <div className={`toast toast--${notice.kind}`} role="status">
      {notice.text}
    </div>
  );
}

export function App() {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const audio = useSynth((s) => s.audio);
  const modules = useSynth((s) => s.patch.modules.length);
  const authDialogOpen = useAuth((s) => s.dialog !== null);

  useEffect(() => {
    void useAuth.getState().init();
  }, []);

  return (
    <div className="app">
      <TopBar onOpenLibrary={() => setLibraryOpen(true)} />
      <div className="workspace">
        <Palette />
        <main className="stage">
          <Canvas />
          {audio !== 'on' && modules > 0 && (
            <div className="stage__banner">Audio is off. Press the power button, or play a key, to start.</div>
          )}
        </main>
      </div>
      <footer className="statusbar">
        <span><b>Patch</b> drag from a jack to another jack</span>
        <span><b>Unplug</b> right-click a jack, or click a cable and press Delete</span>
        <span><b>Knobs</b> drag · shift = fine · double-click = reset</span>
        <span className="statusbar__legend">
          <i className="swatch swatch--audio" /> audio
          <i className="swatch swatch--cv" /> CV
          <i className="swatch swatch--gate" /> gate
        </span>
      </footer>
      {libraryOpen && <Library onClose={() => setLibraryOpen(false)} />}
      {authDialogOpen && <AuthDialog />}
      <Toast />
    </div>
  );
}
