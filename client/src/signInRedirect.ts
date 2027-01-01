/**
 * Signing in (and out) through Cognito means leaving the page: the browser visits Cognito's login page
 * and comes back. That reloads the app, which would throw away a patch the person has been building.
 *
 * So before leaving we put the editor's state in `sessionStorage` (this tab only, gone when the tab
 * closes), and when the page loads again `restoreDraft` puts it back. If the person was in the middle
 * of saving, that intent is stored too, so the save can finish by itself once they are signed in.
 */
import { normalizePatch, validatePatchData, type PatchData } from '@patchwork/shared';
import { useSynth } from './store';

const KEY = 'patchwork.draft';

/** What the person was in the middle of doing when sign-in interrupted them. */
export type SignInIntent = 'save' | 'saveAsNew';

interface Draft {
  patch: PatchData;
  patchName: string;
  patchId: string | null;
  isFactory: boolean;
  dirty: boolean;
  intent?: SignInIntent;
}

/** Store the editor state for the trip to Cognito. Does nothing if there is nothing worth keeping. */
export function rememberDraft(intent?: SignInIntent): void {
  const s = useSynth.getState();
  // A saved, untouched patch can be reopened from the server, so only unsaved work (or a save in
  // progress) needs to survive.
  if (!s.dirty && !intent) return;
  const draft: Draft = { patch: s.patch, patchName: s.patchName, patchId: s.patchId, isFactory: s.isFactory, dirty: s.dirty, intent };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // Storage full or blocked (some private modes): the person just loses the draft, as before.
  }
}

/**
 * Put back the editor state stored by `rememberDraft`, once. Returns whether anything was restored, and
 * the save the person had started. Anything that does not look like a valid patch is ignored: the
 * stored value is just text, so it is checked like any other input.
 */
export function restoreDraft(): { restored: boolean; intent?: SignInIntent } {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return { restored: false };
  }
  if (!raw) return { restored: false };
  try {
    const draft = JSON.parse(raw) as Partial<Draft>;
    if (!validatePatchData(draft.patch).ok) return { restored: false };
    useSynth.setState({
      patch: normalizePatch(draft.patch as PatchData),
      patchName: typeof draft.patchName === 'string' ? draft.patchName.slice(0, 100) : 'Untitled patch',
      patchId: typeof draft.patchId === 'string' ? draft.patchId : null,
      isFactory: draft.isFactory === true,
      dirty: draft.dirty === true,
    });
    const intent = draft.intent === 'save' || draft.intent === 'saveAsNew' ? draft.intent : undefined;
    return { restored: true, intent };
  } catch {
    return { restored: false };
  }
}

/**
 * Leave for Cognito's login page. `origin` tells the server which of our addresses to come back to, so
 * the person returns to the same address they started from.
 */
export function startSignIn(provider: 'google' | 'email', intent?: SignInIntent): void {
  rememberDraft(intent);
  const url = new URL('/api/auth/oidc/start', location.origin);
  url.searchParams.set('origin', location.origin);
  if (provider === 'google') url.searchParams.set('provider', 'google');
  location.assign(url.toString());
}
