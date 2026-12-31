import type { PatchData } from './patch';

/** Row returned by GET /api/patches */
export interface PatchSummary {
  id: string;
  name: string;
  description: string;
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

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: string[];
  };
}
