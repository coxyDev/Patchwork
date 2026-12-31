import type { ApiErrorBody, LoginInput, MeResponse, PatchData, PatchList, PatchRecord, SignupInput } from '@patchwork/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** Called when a non-auth request comes back 401 (e.g. the session expired). */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorized = handler;
}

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
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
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

export const authApi = {
  me: () => request<MeResponse>('/auth/me'),
  signup: (input: SignupInput) => request<MeResponse>('/auth/signup', { method: 'POST', body: JSON.stringify(input) }),
  login: (input: LoginInput) => request<MeResponse>('/auth/login', { method: 'POST', body: JSON.stringify(input) }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
};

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
