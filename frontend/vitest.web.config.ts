// The tests of the browser build's own code (waypointmu-web/webui), run with this package's toolchain:
//
//   npx vitest run --config vitest.web.config.ts
//
import { defineConfig, mergeConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import web from './vite.web.config';

const here = path.dirname(fileURLToPath(import.meta.url));

export default mergeConfig(
  web,
  defineConfig({
    root: path.resolve(here, '..', '..', 'waypointmu-web', 'webui'),
    test: { environment: 'jsdom', globals: true, include: ['tests/**/*.test.{ts,tsx}'] },
  } as object),
);
