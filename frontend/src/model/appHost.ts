// What the app gives the shared renderer (packages/model-view): package pictures, web links through
// the app's opener, and Mudlet's links.
import { createElement, type ReactNode } from 'react';
import { ModelHostProvider, type ModelHost } from '../../packages/model-view/src';
import { openExternal } from '../api/wails';
import { renderScene3d } from './scene3d';
import { mudletImage } from '../mudlet/images';
import { useSessions, useUi } from '../state/stores';

export const appHost: ModelHost = {
  // only a Mudlet world has files the window can ask for (App.MudletFile)
  resolveImage: (session, path) =>
    useSessions.getState().sessions[session]?.mudlet ? mudletImage(session, path) : undefined,
  // the engine draws 3D ships; the app serves them (mud3d.go)
  modelPicture: (_session, picture) => `mud3d/${picture}`,
  // a "mud3d" node's 3D view is drawn in WebGL (wp-mudart-render, from the Studio's checkout beside this one)
  renderWidget: ({ node }, base) => renderScene3d({ node } as Parameters<typeof renderScene3d>[0], base),
  openLink: (_session, href) => openExternal(href),
  runLink: (session, link) => {
    const engine = useUi.getState().engine;
    if (!link.startsWith('mudlet:') || !engine) return false;
    void engine
      .mudletLink(session, link, 0)
      .catch((e: unknown) => useUi.getState().toast('error', String(e)));
    return true;
  },
};

export const AppHost = ({ children }: { children: ReactNode }) =>
  createElement(ModelHostProvider, { host: appHost, children });
