import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Development setup. In production there is no Vite: the Node server serves the built files and the API from one
// origin. In development the page is served by Vite (5173) and the API runs separately (3001), so `/api` calls are
// proxied across. That keeps the browser on a single origin here too, so cookies and CORS behave as they do in production.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://localhost:3001', changeOrigin: true },
    },
  },
  test: {
    // Tests cover pure logic only (layout, parameter curves, stores), not the DOM, so no browser environment is needed.
    environment: 'node',
  },
});
