/**
 * Actions that combine the API, the auth store and the editor store (save, open, delete). They live
 * here, not in components, so the same behaviour is shared by the top bar, the library and Ctrl+S.
 */
import { ApiError, api } from './api';
import { useAuth } from './authStore';
import { useSynth } from './store';

/** A message fit to show in a toast: the server's text, plus up to three detail lines if it sent any. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    return err.details.length ? `${err.message}: ${err.details.slice(0, 3).join('; ')}` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Save to the API: update in place when possible, otherwise create a new patch.
 * Signed-out users are asked to sign in first, and the save then completes by itself.
 */
export async function savePatch({ asNew = false } = {}): Promise<boolean> {
  const auth = useAuth.getState();
  if (!auth.user) {
    auth.openDialog('login', {
      reason: 'Sign in to save your patch. It will be saved as soon as you are in.',
      then: () => void savePatch({ asNew }),
      // For sign-in through Cognito, which leaves the page: name the action so it can be redone on return.
      intent: asNew ? 'saveAsNew' : 'save',
    });
    return false;
  }

  const s = useSynth.getState();
  const input = { name: s.patchName.trim() || 'Untitled patch', data: s.patch };
  try {
    const canUpdate = s.patchId && !s.isFactory && !asNew;
    const record = canUpdate ? await api.updatePatch(s.patchId!, input) : await api.createPatch(input);
    s.markSaved(record);
    s.notify(canUpdate ? 'Patch saved' : 'Saved as a new patch', 'success');
    return true;
  } catch (err) {
    // A 401 already reopened the sign-in dialog; do not stack a second message on it.
    if (!(err instanceof ApiError && err.status === 401)) s.notify(`Could not save: ${describeError(err)}`, 'error');
    return false;
  }
}

/** Load a saved patch into the editor. Returns false (after showing a toast) if it could not be opened. */
export async function openPatch(id: string): Promise<boolean> {
  const s = useSynth.getState();
  try {
    s.loadPatch(await api.getPatch(id));
    return true;
  } catch (err) {
    s.notify(`Could not open patch: ${describeError(err)}`, 'error');
    return false;
  }
}

/** Delete a saved patch. Returns false (after showing a toast) on failure. */
export async function removePatch(id: string): Promise<boolean> {
  const s = useSynth.getState();
  try {
    await api.deletePatch(id);
    // The open patch is now unsaved work again.
    if (s.patchId === id) useSynth.setState({ patchId: null, isFactory: false, dirty: true });
    return true;
  } catch (err) {
    s.notify(`Could not delete: ${describeError(err)}`, 'error');
    return false;
  }
}
