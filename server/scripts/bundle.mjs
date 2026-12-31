// Bundles the API and the shared package into one ESM file: dist/index.mjs.
// The workspace package `@patchwork/shared` is TypeScript source, so it has to be
// compiled in rather than resolved from node_modules at runtime.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/index.mjs',
  sourcemap: true,
  // Optional native binding that `pg` probes for; we use the pure-JS driver.
  external: ['pg-native'],
  // Some bundled CommonJS dependencies call require(); give them one.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'info',
});
