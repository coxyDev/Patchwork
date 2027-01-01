/**
 * Runs once when the page loads: works out whether the person has just come back from signing in (or
 * out, or a failed attempt) and tells them what happened. The server reports the outcome in the address
 * (`?signed_in=1` or `?auth_error=...`); we read it, remove it so a refresh does not repeat it, and
 * restore any work that was set aside for the trip.
 */
import { useAuth } from './authStore';
import { savePatch } from './patchActions';
import { restoreDraft } from './signInRedirect';
import { useSynth } from './store';

/** What to tell the person for each failure the server can report. Generic on purpose: the details are in the server log. */
const ERROR_TEXT: Record<string, string> = {
  cancelled: 'Sign-in was cancelled. You can try again whenever you like.',
  expired: 'That sign-in took too long or was already used. Please try again.',
  unverified_email: 'That provider has not verified your email address, so we could not sign you in.',
  failed: 'We could not sign you in. Please try again.',
};

export function handleSignInReturn(): void {
  const params = new URLSearchParams(location.search);
  const signedIn = params.get('signed_in') === '1';
  const error = params.get('auth_error');
  if (signedIn || error) {
    params.delete('signed_in');
    params.delete('auth_error');
    const rest = params.toString();
    history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  }

  // Any draft set aside for the trip comes back, whichever way the trip ended (signed in, cancelled, signed out).
  const { restored, intent } = restoreDraft();
  const { status, user } = useAuth.getState();
  const notify = useSynth.getState().notify;

  if (error) {
    useAuth.getState().openDialog('login', { error: ERROR_TEXT[error] ?? ERROR_TEXT.failed });
    return;
  }
  if (signedIn) {
    if (status === 'signedIn' && user) {
      notify(`Signed in as ${user.displayName}`, 'success');
      // The person was saving when we interrupted them: finish the job.
      if (intent) void savePatch({ asNew: intent === 'saveAsNew' });
      else if (restored) notify('Your unsaved patch is back. Press Ctrl+S to save it.', 'info');
    } else {
      // The server said yes but the browser did not keep the session cookie.
      useAuth.getState().openDialog('login', { error: 'Signed in, but your browser did not keep the session. Check that cookies are allowed for this site.' });
    }
    return;
  }
  if (restored) notify('Signed out. Your unsaved patch is still here.', 'info');
}
