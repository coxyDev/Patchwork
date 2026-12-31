import { ApiError, api } from './api';
import { useAuth } from './authStore';
import { useSynth } from './store';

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
