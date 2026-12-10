/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// the one codebase for 3D drawing, kept in the Studio's checkout beside this one (its SPEC.md, section 5)
const render = decodeURIComponent(new URL('../../waypointmu-studio/frontend/packages/wp-mudart-render/src/', import.meta.url).pathname);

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
