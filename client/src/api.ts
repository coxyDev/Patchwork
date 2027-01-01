/**
 * Thin typed wrapper around fetch for the REST API. All paths are relative (`/api/...`): in development
 * Vite proxies them to the API server, and in production the same server serves both the page and the API,
 * so the browser sends the session cookie automatically and CORS never comes into it.
 */
import type {
  ApiErrorBody,
  LoginInput,
  LogoutResponse,
  MeResponse,
  PatchData,
  PatchList,
  PatchRecord,
  ProvidersResponse,
  SignupInput,
} from '@patchwork/shared';

/** A failed request. `status` is the HTTP status, or 0 when the server could not be reached at all. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

// The auth store registers a handler here (instead of this file importing it) to avoid a circular import.
type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Called when a non-auth request comes back 401 (e.g. the session expired). */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler;
}

/**
 * Send a JSON request and return the parsed body. Throws ApiError for any non-2xx response, using
 * the server's own error message (see server/src/errors.ts) so it can be shown to the user directly.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  } catch {
    throw new ApiError('Cannot reach the server. Is the API running?', 0);
  }
  if (res.status === 204) return undefined as T; // No Content: nothing to parse (sign out, delete).
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    // A 401 on a normal call means the session ended. Auth calls are excluded: there, 401 just means
    // "wrong password" and the form shows the message.
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
    throw new ApiError(err?.message ?? `Request failed (${res.status})`, res.status, err?.details);
  }
  return body as T;
}

export interface PatchInput {
  name: string;
  description?: string;
  data: PatchData;
}

/** Account endpoints. The server sets or clears the session cookie itself; the client never sees the token. */
export const authApi = {
  me: () => request<MeResponse>('/auth/me'),
  signup: (input: SignupInput) => request<MeResponse>('/auth/signup', { method: 'POST', body: JSON.stringify(input) }),
  login: (input: LoginInput) => request<MeResponse>('/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  /** Resolves to undefined when the server answers 204 (older servers). */
  logout: () => request<LogoutResponse | undefined>('/auth/logout', { method: 'POST' }),
  /** Which sign-in methods this server offers. */
  providers: () => request<ProvidersResponse>('/auth/providers'),
};

/** Patch endpoints. Reads work signed out (factory presets); writes need a session. */
export const api = {
  listPatches(q = '') {
    const params = new URLSearchParams({ limit: '100' });
    if (q.trim()) params.set('q', q.trim());
    return request<PatchList>(`/patches?${params}`);
  },
  getPatch: (id: string) => request<PatchRecord>(`/patches/${id}`),
  createPatch: (input: PatchInput) => request<PatchRecord>('/patches', { method: 'POST', body: JSON.stringify(input) }),
  updatePatch: (id: string, input: PatchInput) =>
    request<PatchRecord>(`/patches/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
  deletePatch: (id: string) => request<void>(`/patches/${id}`, { method: 'DELETE' }),
};
