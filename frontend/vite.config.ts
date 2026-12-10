/// <reference types="vitest" />
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The one codebase for 3D drawing, kept in the Studio's checkout beside this one (its SPEC.md, section 5). Where it is
// is written once, in tsconfig.json's "paths": the first of those folders that exists is used (README.md).
const tsconfig = JSON.parse(readFileSync(new URL('./tsconfig.json', import.meta.url), 'utf8'));
const folders: string[] = tsconfig.compilerOptions.paths['wp-mudart-render/*'];
const render = folders
  .map((p) => fileURLToPath(new URL(p.replace(/\*$/, ''), import.meta.url)))
  .find((p) => existsSync(p));
if (!render) throw new Error(`wp-mudart-render was not found in any of: ${folders.join(', ')} (see README.md)`);

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    dedupe: ['react', 'react-dom', 'zustand'],
    alias: [{ find: /^wp-mudart-render\/(.+)$/, replacement: render + '$1.ts' }],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    // the app, plus the standalone graphics page (docs/GFX.md)
    rollupOptions: { input: { index: 'index.html', 'gfx-demo': 'gfx-demo.html' } },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
