// A package's typeface on a screen's ordinary widgets: registered as a drawing's fonts are, and
// named by the screen's font tokens.
import { cleanup, render } from '@testing-library/react';
import { GpScreenView } from '../packages/model-view/src/gplus/ScreenView';

afterEach(cleanup);

const font = { viewBox: [], layers: [], hits: [], boxes: {}, fonts: [{ family: 'Teko', src: 'data:font/ttf;base64,AAAA' }] };

describe('packaged fonts', () => {
  const style = (frames: Record<string, typeof font>): string => {
    const { container } = render(
      <GpScreenView
        frames={frames}
        activate={() => undefined}
        screen={{
          region: 'main',
          package: 'a/b',
          view: 'v',
          id: 'v',
          nodes: [{ id: 'main/b', widget: 'button', props: { text: 'Fire' } }],
          tokens: { 'font.body': 'Teko' },
          fonts: [{ token: 'font.body', family: 'Teko', package: 'a/b', file: 'art/teko.ttf' }],
        }}
      />,
    );
    return container.querySelector<HTMLElement>('[data-gp-screen]')!.style.fontFamily;
  };

  it('names the registered face first', () => {
    expect(style({ 'font:a/b/art/teko.ttf': font })).toMatch(/^"?mudart-[a-z0-9]+-Teko"?, "?Teko"?, system-ui, sans-serif$/);
  });

  it('keeps the family by name without the file', () => {
    expect(style({})).toMatch(/^"?Teko"?, system-ui, sans-serif$/);
  });
});
