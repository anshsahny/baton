import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Forge serves the build from a sub-path, so assets must be relative.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', target: 'es2022', emptyOutDir: true },
});
