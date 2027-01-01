import { create } from 'zustand';
import type { AuthUser, LoginInput, ProvidersResponse, SignupInput } from '@patchwork/shared';
import { authApi, setUnauthorizedHandler } from './api';
import { rememberDraft, startSignIn, type SignInIntent } from './signInRedirect';
import { useSynth } from './store';

export type AuthMode = 'login' | 'signup';

export interface AuthDialog {
  mode: AuthMode;
  /** Why the dialog opened, e.g. "Sign in to save your patch". */
  reason?: string;
  /** Runs once, after a successful password sign in/up (e.g. finish the save the user started). */
  then?: () => void;
  /**
   * What the person was doing, for sign-in through Cognito. That leaves the page, so a function cannot
   * survive the trip; this names the action instead, and it is redone on return (see signInReturn.ts).
   */
  intent?: SignInIntent;
  /** Something went wrong on the way (for example the person cancelled), to show in the dialog. */
  error?: string;
}

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: AuthUser | null;
  dialog: AuthDialog | null;
  /** Which sign-in methods the server offers. With none, the dialog falls back to the password form. */
  providers: ProvidersResponse;

  init(): Promise<void>;
  /** Go to Cognito's login page (leaves this page; unsaved work is set aside and restored on return). */
  signInWith(provider: 'google' | 'email'): void;
  signup(input: SignupInput): Promise<void>;
  login(input: LoginInput): Promise<void>;
  logout(): Promise<void>;
  openDialog(mode: AuthMode, opts?: Pick<AuthDialog, 'reason' | 'then' | 'intent' | 'error'>): void;
  switchMode(mode: AuthMode): void;
  closeDialog(): void;
}

export const useAuth = create<AuthState>((set, get) => {
  const signedIn = (user: AuthUser) => {
    const then = get().dialog?.then;
    set({ status: 'signedIn', user, dialog: null });
    then?.();
  };

  return {
    status: 'loading',
    user: null,
    dialog: null,
    providers: { cognito: false, google: false },

    async init() {
      // Ask both questions together; the page waits for the answers before showing any sign-in buttons.
      const [me, providers] = await Promise.allSettled([authApi.me(), authApi.providers()]);
      if (providers.status === 'fulfilled') set({ providers: providers.value });
      // API unreachable: the editor still works, just signed out.
      const user = me.status === 'fulfilled' ? me.value.user : null;
      set(user ? { status: 'signedIn', user } : { status: 'signedOut', user: null });
    },

    signInWith(provider) {
      startSignIn(provider, get().dialog?.intent);
    },

    // These throw ApiError so the dialog can show the message next to the form.
    async signup(input) {
      signedIn((await authApi.signup(input)).user!);
    },

    async login(input) {
      signedIn((await authApi.login(input)).user!);
    },

    async logout() {
      let logoutUrl: string | null = null;
      try {
        logoutUrl = (await authApi.logout())?.logoutUrl ?? null;
      } catch {
        // Even if the request failed, drop local state; the cookie expires on its own.
      }
      set({ status: 'signedOut', user: null });
      useSynth.getState().detachFromAccount();
      if (logoutUrl) {
        // People who signed in through Cognito also have a session on Cognito's page. End it too, or
        // pressing "sign in" next would silently sign them straight back in. That visit leaves the page,
        // so set the open patch aside first; it is put back when Cognito returns us here.
        rememberDraft();
        location.assign(logoutUrl);
        return;
      }
      useSynth.getState().notify('Signed out', 'info');
    },

    openDialog(mode, opts) {
      set({ dialog: { mode, ...opts } });
    },

    switchMode(mode) {
      set((s) => (s.dialog ? { dialog: { ...s.dialog, mode } } : s));
    },

    closeDialog() {
      set({ dialog: null });
    },
  };
});

// A 401 from a normal API call means the session ended (expired, or signed out in another tab).
setUnauthorizedHandler(() => {
  const { status, user } = useAuth.getState();
  if (status !== 'signedIn' || !user) return;
  useAuth.setState({
    status: 'signedOut',
    user: null,
    dialog: { mode: 'login', reason: 'Your session has ended. Sign in again to continue.' },
  });
  useSynth.getState().detachFromAccount();
});
