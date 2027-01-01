/** Top bar: patch name and status, file actions, account controls, and the audio power button. */
import { useEffect } from 'react';
import { useAuth } from '../authStore';
import { savePatch } from '../patchActions';
import { useSynth } from '../store';

interface TopBarProps {
  onOpenLibrary: () => void;
}

export function TopBar({ onOpenLibrary }: TopBarProps) {
  const name = useSynth((s) => s.patchName);
  const setName = useSynth((s) => s.setName);
  const dirty = useSynth((s) => s.dirty);
  const isFactory = useSynth((s) => s.isFactory);
  const patchId = useSynth((s) => s.patchId);
  const audio = useSynth((s) => s.audio);
  const audioError = useSynth((s) => s.audioError);
  const powerOn = useSynth((s) => s.powerOn);
  const powerOff = useSynth((s) => s.powerOff);
  const newPatch = useSynth((s) => s.newPatch);
  const user = useAuth((s) => s.user);
  const authStatus = useAuth((s) => s.status);
  const openDialog = useAuth((s) => s.openDialog);
  const logout = useAuth((s) => s.logout);

  // Guards the New action; opening from the library has its own check.
  const confirmDiscard = () => !dirty || window.confirm('You have unsaved changes. Discard them?');

  // Ctrl/Cmd+S saves. preventDefault stops the browser's own "save page" dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void savePatch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const on = audio === 'on';
  return (
    <header className="topbar">
      <div className="brand" aria-label="Patchwork">
        <span className="brand__mark" aria-hidden="true">
          <i /><i /><i />
        </span>
        Patchwork
      </div>

      <div className="topbar__patch">
        <input
          className="topbar__name"
          value={name}
          maxLength={100}
          aria-label="Patch name"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
        />
        <span className={`badge${dirty ? ' badge--dirty' : ''}`}>
          {isFactory ? 'Factory preset' : dirty ? 'Unsaved' : patchId ? 'Saved' : 'New'}
        </span>
      </div>

      <div className="topbar__actions">
        <button type="button" className="btn" onClick={() => confirmDiscard() && newPatch()}>
          New
        </button>
        <button type="button" className="btn" onClick={onOpenLibrary}>
          Library
        </button>
        <button type="button" className="btn" onClick={() => void savePatch()} title="Ctrl+S">
          {/* Factory presets are read-only, so saving one always creates a new patch of your own (hence the dialog). */}
          {isFactory || !patchId ? 'Save…' : 'Save'}
        </button>
        {patchId && !isFactory && (
          <button type="button" className="btn" onClick={() => void savePatch({ asNew: true })}>
            Save as copy
          </button>
        )}
        <span className="topbar__sep" aria-hidden="true" />
        {user ? (
          <div className="user">
            <span className="user__avatar" aria-hidden="true">{user.displayName.slice(0, 1).toUpperCase()}</span>
            <span className="user__name" title={user.email}>{user.displayName}</span>
            <button type="button" className="btn btn--ghost" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        ) : (
          authStatus !== 'loading' && (
            <>
              <button type="button" className="btn" onClick={() => openDialog('login')}>
                Sign in
              </button>
              <button type="button" className="btn btn--primary" onClick={() => openDialog('signup')}>
                Sign up
              </button>
            </>
          )
        )}
        <button
          type="button"
          className={`power${on ? ' is-on' : ''}${audio === 'error' ? ' is-error' : ''}`}
          onClick={() => void (on ? powerOff() : powerOn())}
          aria-pressed={on}
          title={audioError ?? (on ? 'Audio is running. Click to mute.' : 'Click to start audio')}
        >
          <span className="power__led" />
          {audio === 'starting' ? 'Starting…' : audio === 'error' ? 'Audio error' : on ? 'Audio on' : 'Audio off'}
        </button>
      </div>
    </header>
  );
}
