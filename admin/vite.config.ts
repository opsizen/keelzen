import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Served by the Keelzen server at /admin (it reads admin/dist). Dev: run the server (`npm run dev` at the repo root, port 8080),
// then `npm run dev` here; API, preview and media calls are proxied to KEELZEN_API (default http://localhost:8080).
const api = process.env.KEELZEN_API || 'http://localhost:8080';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/admin/',
  plugins: [react()],
  resolve: { alias: { '@inter': fileURLToPath(new URL('./node_modules/@fontsource-variable/inter/files', import.meta.url)) } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, reportCompressedSize: true },
  server: { port: 5183, strictPort: true, proxy: Object.fromEntries(['/api', '/_kz', '/media', '/mcp'].map((p) => [p, { target: api, changeOrigin: false }])) },
  // The time limit ends a test that hangs. It leaves room for several of the waits that tests/setup.ts allows.
  test: { environment: 'happy-dom', include: ['tests/**/*.test.{ts,tsx}'], setupFiles: ['tests/setup.ts'], testTimeout: 180_000 },
} as never);
