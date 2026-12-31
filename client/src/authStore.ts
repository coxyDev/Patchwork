import { create } from 'zustand';
import type { AuthUser, LoginInput, SignupInput } from '@patchwork/shared';
import { authApi, setUnauthorizedHandler } from './api';
import { useSynth } from './store';

export type AuthMode = 'login' | 'signup';

export interface AuthDialog {
  mode: AuthMode;
  /** Why the dialog opened, e.g. "Sign in to save your patch". */
  reason?: string;
  /** Runs once, after a successful sign in/up (e.g. finish the save the user started). */
  then?: () => void;
}

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: AuthUser | null;
  dialog: AuthDialog | null;

  init(): Promise<void>;
  signup(input: SignupInput): Promise<void>;
  login(input: LoginInput): Promise<void>;
  logout(): Promise<void>;
  openDialog(mode: AuthMode, opts?: Pick<AuthDialog, 'reason' | 'then'>): void;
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

    async init() {
      try {
        const { user } = await authApi.me();
        set(user ? { status: 'signedIn', user } : { status: 'signedOut', user: null });
      } catch {
        // API unreachable: the editor still works, just signed out.
        set({ status: 'signedOut', user: null });
      }
    },

    // These throw ApiError so the dialog can show the message next to the form.
    async signup(input) {
      signedIn((await authApi.signup(input)).user!);
    },

    async login(input) {
      signedIn((await authApi.login(input)).user!);
    },

    async logout() {
      try {
        await authApi.logout();
      } catch {
        // Even if the request failed, drop local state; the cookie expires on its own.
      }
      set({ status: 'signedOut', user: null });
      useSynth.getState().detachFromAccount();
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
