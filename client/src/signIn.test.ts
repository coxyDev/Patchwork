// The trip to Cognito's login page and back: unsaved work must survive it, a save that was interrupted
// must finish by itself, and the outcome (success, cancelled, failed) must reach the person clearly.
// The browser pieces (sessionStorage, location, history) are replaced with simple stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from './authStore';
import { rememberDraft, restoreDraft, startSignIn } from './signInRedirect';
import { handleSignInReturn } from './signInReturn';
import { useSynth } from './store';

const user = { id: 'u1', email: 'ada@example.com', displayName: 'Ada' };

let storage: Map<string, string>;
let location: { origin: string; pathname: string; search: string; hash: string; assign: ReturnType<typeof vi.fn> };
let history: { replaceState: ReturnType<typeof vi.fn> };
let requests: { url: string; method?: string }[];

function stubBrowser(search = '') {
  storage = new Map();
  location = { origin: 'https://patchwork.test', pathname: '/', search, hash: '', assign: vi.fn() };
  history = { replaceState: vi.fn() };
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
}

/** A page reload: fresh location and history (with the given query string), but sessionStorage survives, as in a real tab. */
function reloadPage(search: string) {
  const kept = [...storage.entries()];
  stubBrowser(search);
  for (const [k, v] of kept) storage.set(k, v);
}

/** A scripted API: answers patch saves and sign-out, and records what was asked. */
function stubApi(logoutUrl: string | null = null) {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method });
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/auth/logout')) return json(200, { logoutUrl });
      if (url.endsWith('/patches') && init?.method === 'POST') return json(201, { id: 'new-1', name: 'Saved', isFactory: false });
      return json(404, { error: { code: 'not_found', message: 'no' } });
    }),
  );
}

/** Make the open patch a real piece of unsaved work. */
function makeUnsavedWork() {
  useSynth.getState().newPatch();
  useSynth.getState().addModule('vco', 10, 20);
  useSynth.getState().setName('My drone');
}

beforeEach(() => {
  stubBrowser();
  stubApi();
  useAuth.setState({ status: 'signedOut', user: null, dialog: null, providers: { cognito: true, google: true } });
  useSynth.getState().newPatch();
});
afterEach(() => vi.unstubAllGlobals());

describe('setting work aside for the trip', () => {
  it('keeps unsaved work and puts it back, once', () => {
    makeUnsavedWork();
    rememberDraft();
    useSynth.getState().newPatch(); // the page reloaded: a fresh editor
    expect(useSynth.getState().patch.modules).toHaveLength(0);

    expect(restoreDraft()).toEqual({ restored: true, intent: undefined });
    expect(useSynth.getState().patch.modules.map((m) => m.type)).toEqual(['vco']);
    expect(useSynth.getState().patchName).toBe('My drone');
    expect(useSynth.getState().dirty).toBe(true);
    expect(restoreDraft().restored).toBe(false); // used up
  });

  it('keeps nothing when there is nothing unsaved', () => {
    rememberDraft();
    expect(storage.size).toBe(0);
  });

  it('remembers a save in progress even when the patch was not otherwise changed', () => {
    useSynth.getState().newPatch();
    rememberDraft('save');
    expect(restoreDraft()).toMatchObject({ restored: true, intent: 'save' });
  });

  it('ignores a damaged or tampered draft instead of breaking the editor', () => {
    storage.set('patchwork.draft', '{not json');
    expect(restoreDraft().restored).toBe(false);
    storage.set('patchwork.draft', JSON.stringify({ patch: { version: 1, modules: [{ id: 'x', type: 'nonsense' }], cables: [] } }));
    expect(restoreDraft().restored).toBe(false);
    expect(useSynth.getState().patch.modules).toHaveLength(0);
    expect(storage.size).toBe(0); // and it is cleared either way
  });
});

describe('leaving for the login page', () => {
  it('goes to the server start address with the current origin, and asks for Google only when chosen', () => {
    startSignIn('email');
    const email = new URL(location.assign.mock.calls[0]![0] as string);
    expect(email.origin + email.pathname).toBe('https://patchwork.test/api/auth/oidc/start');
    expect(email.searchParams.get('origin')).toBe('https://patchwork.test');
    expect(email.searchParams.has('provider')).toBe(false);

    startSignIn('google');
    expect(new URL(location.assign.mock.calls[1]![0] as string).searchParams.get('provider')).toBe('google');
  });

  it('saves the work first, with the action that was interrupted', () => {
    makeUnsavedWork();
    useAuth.getState().openDialog('login', { intent: 'save' });
    useAuth.getState().signInWith('google');
    useSynth.getState().newPatch();
    expect(restoreDraft()).toMatchObject({ restored: true, intent: 'save' });
  });
});

describe('coming back', () => {
  it('cleans the address and finishes the interrupted save', async () => {
    makeUnsavedWork();
    rememberDraft('save');
    useSynth.getState().newPatch(); // the page reloaded: a fresh editor
    reloadPage('?signed_in=1');
    useAuth.setState({ status: 'signedIn', user });

    handleSignInReturn();
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/');
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'POST' && r.url.endsWith('/patches'))).toBe(true));
    await vi.waitFor(() => expect(useSynth.getState().patchId).toBe('new-1'));
  });

  it('puts the work back without saving when no save was in progress', () => {
    makeUnsavedWork();
    rememberDraft();
    useSynth.getState().newPatch();
    reloadPage('?signed_in=1');
    useAuth.setState({ status: 'signedIn', user });

    handleSignInReturn();
    expect(useSynth.getState().patch.modules).toHaveLength(1);
    expect(requests).toHaveLength(0);
    expect(useSynth.getState().notice?.text).toMatch(/unsaved patch is back/i);
  });

  it.each([
    ['cancelled', /cancelled/i],
    ['expired', /too long/i],
    ['failed', /could not sign you in/i],
    ['unverified_email', /not verified/i],
    ['something_new', /could not sign you in/i],
  ])('explains a %s sign-in in the dialog, not with a raw code', (code, message) => {
    stubBrowser(`?auth_error=${code}`);
    handleSignInReturn();
    expect(useAuth.getState().dialog?.error).toMatch(message);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('warns if the server said yes but the browser kept no session', () => {
    stubBrowser('?signed_in=1');
    handleSignInReturn(); // still signed out
    expect(useAuth.getState().dialog?.error).toMatch(/cookies/i);
  });

  it('keeps unrelated address parts when cleaning up', () => {
    stubBrowser('?signed_in=1&keep=me');
    useAuth.setState({ status: 'signedIn', user });
    handleSignInReturn();
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/?keep=me');
  });

  it('does nothing on an ordinary page load', () => {
    handleSignInReturn();
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(useAuth.getState().dialog).toBeNull();
  });
});

describe('signing out', () => {
  it('also visits the Cognito sign-out address, setting the work aside first', async () => {
    stubApi('https://login.example/logout?x=1');
    useAuth.setState({ status: 'signedIn', user });
    makeUnsavedWork();
    await useAuth.getState().logout();
    expect(location.assign).toHaveBeenCalledWith('https://login.example/logout?x=1');
    expect(storage.has('patchwork.draft')).toBe(true);
    expect(useAuth.getState().status).toBe('signedOut');
  });

  it('stays on the page when there is no Cognito session to end', async () => {
    stubApi(null);
    useAuth.setState({ status: 'signedIn', user });
    await useAuth.getState().logout();
    expect(location.assign).not.toHaveBeenCalled();
    expect(useSynth.getState().notice?.text).toBe('Signed out');
  });

  it('says so on return, and the open patch is detached from the account', () => {
    makeUnsavedWork();
    rememberDraft();
    useSynth.getState().newPatch();
    reloadPage(''); // Cognito sent us back to the plain address
    handleSignInReturn();
    expect(useSynth.getState().notice?.text).toMatch(/signed out/i);
    expect(useSynth.getState().patch.modules).toHaveLength(1);
  });
});

describe('which buttons to show', () => {
  it('learns what the server offers, and falls back to none if it cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/auth/providers')
          ? new Response(JSON.stringify({ cognito: true, google: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })
          : new Response(JSON.stringify({ user: null }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    );
    await useAuth.getState().init();
    expect(useAuth.getState().providers).toEqual({ cognito: true, google: false });

    useAuth.setState({ providers: { cognito: false, google: false } });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await useAuth.getState().init();
    expect(useAuth.getState()).toMatchObject({ status: 'signedOut', providers: { cognito: false, google: false } });
  });
});
