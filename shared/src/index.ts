/**
 * Code shared by the client and the server. It is consumed as TypeScript source (no build step):
 *  - catalog.ts   what modules exist, their jacks and parameters (the single source of truth)
 *  - patch.ts     the saved-patch format and its validation
 *  - graph.ts     feedback-loop detection
 *  - presets.ts   the built-in factory patches
 *  - api.ts, auth.ts  request/response types and input rules for the REST API
 */
export * from './catalog';
export * from './patch';
export * from './graph';
export * from './presets';
export * from './api';
export * from './auth';
