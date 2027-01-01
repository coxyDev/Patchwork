/** Response shapes of the patch API, shared so the client and server cannot drift apart. */
import type { PatchData } from './patch';

/** Row returned by GET /api/patches */
export interface PatchSummary {
  id: string;
  name: string;
  description: string;
  /** True for the built-in presets: readable by everyone, never editable or deletable. */
  isFactory: boolean;
  moduleCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Full patch returned by GET/POST/PUT /api/patches/:id */
export interface PatchRecord extends Omit<PatchSummary, 'moduleCount'> {
  data: PatchData;
}

export interface PatchList {
  items: PatchSummary[];
  total: number;
}

/** The one error format every failing request returns (see server/src/errors.ts). */
export interface ApiErrorBody {
  error: {
    /** Stable identifier for programs to branch on, e.g. 'invalid_credentials'. */
    code: string;
    message: string;
    /** Per-field or per-rule problems, when there are several. */
    details?: string[];
  };
}
