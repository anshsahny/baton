import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Forge serves the build from a sub-path, so assets must be relative.
// `vite --mode harness` (npm run harness) previews the UI locally with a mock @forge/bridge and demo
// data from harness/; the production build never includes it.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', target: 'es2022', emptyOutDir: true },
  ...(mode === 'harness'
    ? {
        resolve: { alias: { '@forge/bridge': fileURLToPath(new URL('./harness/bridge.ts', import.meta.url)) } },
        server: { port: 5199, strictPort: true, fs: { allow: ['../..'] } },
        // `vite build --mode harness`: an unminified production build of the preview, to debug build-only bugs.
        build: { outDir: 'dist-harness', target: 'es2022', emptyOutDir: true, minify: false },
        preview: { port: 5198, strictPort: true },
      }
    : {}),
}));
