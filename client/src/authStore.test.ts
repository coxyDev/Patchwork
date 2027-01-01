// Auth store tests. The network is replaced by a scripted fake `fetch`, so these check the client's own logic
// (state changes, the pending-action replay, the expired-session flow) without needing a server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';
import { useAuth } from './authStore';
import { useSynth } from './store';

/** Maps a request to a canned response, so each test can describe how the "server" behaves. */
type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown };

function mockServer(handler: Handler) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = handler(url, init);
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const user = { id: 'u1', email: 'ada@example.com', displayName: 'Ada' };

beforeEach(() => {
  useAuth.setState({ status: 'loading', user: null, dialog: null });
  useSynth.getState().newPatch();
});
afterEach(() => vi.unstubAllGlobals());

describe('auth store', () => {
  it('restores a session on load', async () => {
    mockServer(() => ({ status: 200, body: { user } }));
    await useAuth.getState().init();
    expect(useAuth.getState()).toMatchObject({ status: 'signedIn', user });
  });

  it('is signed out when there is no session, or the API is down', async () => {
    mockServer(() => ({ status: 200, body: { user: null } }));
    await useAuth.getState().init();
    expect(useAuth.getState().status).toBe('signedOut');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    await useAuth.getState().init();
    expect(useAuth.getState()).toMatchObject({ status: 'signedOut', user: null });
  });

  it('signs in, closes the dialog and runs the pending action once', async () => {
    mockServer(() => ({ status: 200, body: { user } }));
    const then = vi.fn();
    useAuth.getState().openDialog('login', { reason: 'Sign in to save', then });
    await useAuth.getState().login({ email: 'ada@example.com', password: 'whatever-password' });
    expect(useAuth.getState()).toMatchObject({ status: 'signedIn', user, dialog: null });
    expect(then).toHaveBeenCalledTimes(1);
  });

  it('surfaces the server message and stays signed out on bad credentials', async () => {
    mockServer(() => ({ status: 401, body: { error: { code: 'invalid_credentials', message: 'Incorrect email or password' } } }));
    await expect(useAuth.getState().login({ email: 'a@example.com', password: 'nope-nope-nope' })).rejects.toMatchObject({
      message: 'Incorrect email or password',
      status: 401,
    });
    expect(useAuth.getState().status).not.toBe('signedIn');
    expect(useAuth.getState().user).toBeNull();
  });

  it('a failed sign-in does not trigger the "session ended" flow', async () => {
    mockServer(() => ({ status: 401, body: { error: { code: 'invalid_credentials', message: 'x' } } }));
    useAuth.setState({ status: 'signedIn', user });
    await expect(useAuth.getState().login({ email: 'a@example.com', password: 'bad-password-1' })).rejects.toBeInstanceOf(ApiError);
    // /auth/* 401s are credential errors, not an expired session.
    expect(useAuth.getState().status).toBe('signedIn');
  });

  it('signs out: clears the user and detaches the open patch from the account', async () => {
    mockServer(() => ({ status: 204 }));
    useAuth.setState({ status: 'signedIn', user });
    useSynth.getState().loadPatch({
      id: 'p1',
      name: 'Mine',
      isFactory: false,
      data: { version: 1, modules: [{ id: 'o', type: 'output', x: 0, y: 0, params: { volume: 0.6 } }], cables: [] },
    });
    await useAuth.getState().logout();
    expect(useAuth.getState()).toMatchObject({ status: 'signedOut', user: null });
    expect(useSynth.getState().patchId).toBeNull();
    expect(useSynth.getState().dirty).toBe(true); // the work is still there, now unsaved
    expect(useSynth.getState().patch.modules).toHaveLength(1);
  });

  it('still signs out locally if the logout request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    useAuth.setState({ status: 'signedIn', user });
    await useAuth.getState().logout();
    expect(useAuth.getState().user).toBeNull();
  });

  it('reopens sign-in when a patch request returns 401 (expired session)', async () => {
    mockServer(() => ({ status: 401, body: { error: { code: 'unauthenticated', message: 'Sign in to continue' } } }));
    useAuth.setState({ status: 'signedIn', user });
    await expect(api.listPatches()).rejects.toMatchObject({ status: 401 });
    const s = useAuth.getState();
    expect(s.status).toBe('signedOut');
    expect(s.dialog?.mode).toBe('login');
    expect(s.dialog?.reason).toMatch(/session has ended/i);
  });

  it('keeps a factory preset attached after sign-out (it is not the user\'s)', async () => {
    mockServer(() => ({ status: 204 }));
    useAuth.setState({ status: 'signedIn', user });
    useSynth.getState().loadPatch({
      id: 'factory-1',
      name: 'Init Voice',
      isFactory: true,
      data: { version: 1, modules: [], cables: [] },
    });
    await useAuth.getState().logout();
    expect(useSynth.getState().patchId).toBe('factory-1');
    expect(useSynth.getState().dirty).toBe(false);
  });
});
