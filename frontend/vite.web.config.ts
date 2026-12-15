import { existsSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The browser build's React app lives in the waypointmu-web package (`webui/src`). It imports the
// shared client through the `@client` alias and installs its forked views via the UI seam. Run from
// this directory so the client's toolchain and node_modules are used:
//
//   npx vite build --config vite.web.config.ts
//
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const clientSrc = path.join(here, 'src');
const webuiSrc = path.join(repo, 'waypointmu-web', 'webui', 'src');
const nm = path.join(here, 'node_modules');

// The 3D renderer lives in the engine checkout; resolve it the same way vite.config.ts does.
const tsconfig = JSON.parse(readFileSync(path.join(here, 'tsconfig.json'), 'utf8'));
const renderFolders: string[] = tsconfig.compilerOptions.paths['wp-mudart-render/*'];
const render = renderFolders
  .map((p) => path.resolve(here, p.replace(/\*$/, '')))
  .find((p) => existsSync(p));
if (!render) throw new Error(`wp-mudart-render not found in: ${renderFolders.join(', ')}`);
const renderBase = render.endsWith('/') ? render : render + '/';

// The help content is big, so it must arrive with the help browser and not with the app: where App loads
// the shared HelpBrowser on first use, load the web package's one, which brings the topics along.
function lazyWebHelp(): Plugin {
  let used = false;
  return {
    name: 'web-lazy-help',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source !== './components/help/HelpBrowser' || !importer?.endsWith('/src/App.tsx')) return null;
      used = true;
      return path.join(webuiSrc, 'help', 'HelpBrowser.tsx');
    },
    buildEnd(error) {
      // without it the web app would have no help at all
      if (!error && !used) this.error('App.tsx no longer imports ./components/help/HelpBrowser: update lazyWebHelp');
    },
  };
}

// The web package has no node_modules: its CodeMirror imports, tests included, resolve as this package's own do, so that
// there is one copy of CodeMirror.
function webCodeMirror(): Plugin {
  return {
    name: 'web-codemirror',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (!/^@(codemirror|lezer)\//.test(source) || !importer?.startsWith(path.dirname(webuiSrc) + path.sep)) return null;
      return this.resolve(source, path.join(clientSrc, 'main.tsx'), { ...options, skipSelf: true });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [lazyWebHelp(), webCodeMirror(), react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'zustand'],
    alias: [
      { find: /^wp-mudart-render\/(.+)$/, replacement: renderBase + '$1.ts' },
      { find: '@client', replacement: clientSrc },
      { find: /^react\/jsx-runtime$/, replacement: path.join(nm, 'react/jsx-runtime') },
      { find: /^react\/jsx-dev-runtime$/, replacement: path.join(nm, 'react/jsx-dev-runtime') },
      { find: /^react-dom\/client$/, replacement: path.join(nm, 'react-dom/client') },
      { find: /^react-dom$/, replacement: path.join(nm, 'react-dom') },
      { find: /^react$/, replacement: path.join(nm, 'react') },
    ],
  },
  server: {
    fs: { allow: [here, repo] },
  },
  build: {
    outDir: path.join(repo, 'waypointmu-web', '.webui-dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: path.join(webuiSrc, 'main.tsx'),
      output: {
        entryFileNames: 'assets/app-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
