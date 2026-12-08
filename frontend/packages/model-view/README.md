# @waypointmu/model-view

Draws waypointmu's widget trees (the engine's UI model: `ui.Snapshot`, `ui.Update`, `gui.Layout`) in
React. The WaypointMU Client and the Studio share it. It is TypeScript source: the consuming Vite
project compiles it. It has no stores, docking or engine calls of the application's.

## Use it from a sibling Vite project

`package.json` (the path is relative to your frontend's `package.json`):

```json
"dependencies": {
  "@waypointmu/model-view": "file:../../waypointmu-client/frontend/packages/model-view",
  "react": "^18.3.1",
  "react-dom": "^18.3.1",
  "zustand": "^4.5.5"
}
```

`vite.config.ts` (one copy of React, and let the dev server read the folder):

```ts
resolve: { dedupe: ['react', 'react-dom', 'zustand'] },
server: { fs: { allow: ['.', '../../waypointmu-client/frontend/packages/model-view'] } },
```

`tsconfig.json`: `"moduleResolution": "Bundler"` and `"preserveSymlinks": true` (without it TypeScript
finds a second copy of React's types next to the folder).

## Entry points

```tsx
import { followModel, useModel, WindowView, TreeView, NodeView, ModelRoot, ModelHostProvider } from '@waypointmu/model-view';
import '@waypointmu/model-view/styles.css';

// 1. follow a model stream: { model(), on('model.snapshot' | 'model.update' | 'model.layout' | 'model.panels', cb) }
const off = followModel(source);

// 2a. one window of a world, with its title and theme
<WindowView session="w" window="stats" activate={activate} />
// 2b. a tree you hold, no store
<TreeView tree={snapshot} theme={layout?.theme} state={layout?.state} activate={activate} />
// 2c. a bare node (put it inside ModelRoot so theme variables apply)
<ModelRoot><NodeView node={root} tree="t" window="" session="" activate={activate} /></ModelRoot>
```

- `activate(session, {tree, node, event, window, value?})` is every event; send it to the engine
  (`front/gui.Activation`) or record it.
- Every element a node draws has `data-node="<node id>"` (designer selection:
  `target.closest('[data-node]')`).
- `@waypointmu/model-view/artsvg` is the SVG sanitiser and animator for compiled art; `CanvasView` is
  exported from the main entry.

## GMCP+ screens (`@waypointmu/model-view/gplus`)

`GpScreenView` draws a `gplus.Model` screen and `GpNodeView` one node (a widget's content). Give them
`frames` (composed `.mudart` drawings by their target), `activate(event)` (send to `World.Activate`)
and, for a screen, `textport(el)`: the application puts the player's own text there. Import
`@waypointmu/model-view/gplus.css`. It draws the optional widgets joystick, radar, lights and
viewscreen, and runs declared effects, transitions and states. `hover-fill` of a hit is not applied.

## What the application may provide (`ModelHostProvider host={...}`)

| Member | For |
|---|---|
| `resolveImage(session, path)` | package pictures as data or blob URLs. Without it only data URLs show; others show alt text. No URL a package names is ever fetched. |
| `modelPicture(session, picture)` | where to fetch a 3D ship's picture (`mud3d` widgets, experimental): serve `mud3d/<picture>` with waypointmu's `ui/mud3d`. Without it they show alt text. |
| `openLink(session, href)` | web links (ask the player first) |
| `runLink(session, link)` | non-web links in console and label runs |
| `renderWidget(props, base)` | draw a widget yourself (code editor, `cmcp.*`, the game text for `textport`); spread `base` on the outer element |

## What is approximate

- `layout.collapse` is not applied, and rows wrap only when a child states `min_w`.
- `canvas` ops, `scene` and `map` data have no fixed shape in the engine: ops and sprites follow the
  CMCP sprite shapes (spec 07), `scene` and `map` are read leniently (see `widgets/graphics.tsx`).
- `editor` is a plain textarea with line numbers (no grammar highlighting).
- `cmcp.*` widgets show their data as text unless the host draws them.
- The `anim` prop (declared transitions) is not run; `drawn` (the engine's running animations) is.
