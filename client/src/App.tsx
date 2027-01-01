/** Page layout: top bar, module palette, the rack, a status bar, plus the library and sign-in dialogs. */
import { useEffect, useState } from 'react';
import { AuthDialog } from './components/AuthDialog';
import { Canvas } from './components/Canvas';
import { Library } from './components/Library';
import { Palette } from './components/Palette';
import { TopBar } from './components/TopBar';
import { useAuth } from './authStore';
import { handleSignInReturn } from './signInReturn';
import { useSynth } from './store';

/** Brief message at the bottom of the screen (saved, errors). Errors stay longer so they can be read. */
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

  // Ask the server who is signed in (via the session cookie) once on load; the top bar shows nothing
  // account-related until this finishes, to avoid flashing "Sign in" at someone who is already signed in.
  // Then, if we have just come back from Cognito's login page, say how it went and restore any saved work.
  useEffect(() => {
    void useAuth.getState().init().then(handleSignInReturn);
  }, []);

  return (
    <div className="app">
      <TopBar onOpenLibrary={() => setLibraryOpen(true)} />
      <div className="workspace">
        <Palette />
        <main className="stage">
          <Canvas />
          {/* Browsers only allow audio after a user gesture, so make it obvious why a loaded preset is silent. */}
          {audio !== 'on' && modules > 0 && (
            <div className="stage__banner">
              Audio is off.
              <button type="button" className="btn btn--primary" onClick={() => void useSynth.getState().powerOn()}>
                Start audio
              </button>
            </div>
          )}
        </main>
      </div>
      <footer className="statusbar">
        <span><b>Patch</b> drag from one jack to another</span>
        <span><b>Unplug</b> right-click a jack, or select a cable and press <kbd>Del</kbd></span>
        <span><b>Knobs</b> drag · <kbd>Shift</kbd> fine · double-click resets</span>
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
