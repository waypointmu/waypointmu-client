// Every widget of the engine's catalogue (waypointmu ui/catalogue*.go) is drawn by the shared
// renderer, keeps data-node, and sends its events back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ModelHostProvider,
  NodeView,
  WIDGETS,
  themeProps,
  type Node,
  type WMTheme,
} from '../packages/model-view/src';
import { childStyle, cssLength } from '../packages/model-view/src/layout';
import { diffLines } from '../packages/model-view/src/widgets/diff';

afterEach(cleanup);

const CATALOGUE = (
  'box row col grid stack tabs split scroll spacer separator textport text rich label console log heading code badge ' +
  'link notice gauge meter spark graph bar-list list table tree kv button toggle select slider input cmdline menu ' +
  'image canvas sprite map menubar statusbar editor diff workspace dialog frame elbow band radar scene layer'
).split(' ');

function draw(node: Node) {
  const activate = vi.fn();
  const view = render(<NodeView node={node} tree="t" window="w" session="s" activate={activate} />);
  const sent = (): [string, unknown][] => activate.mock.calls.map((c) => [c[1].event, c[1].value]);
  return { ...view, activate, sent };
}

const n = (widget: string, props: Node['props'] = {}, extra: Partial<Node> = {}): Node => ({
  id: 'n',
  widget,
  props,
  ...extra,
});

describe('catalogue', () => {
  it.each([...CATALOGUE, 'cmcp.helm'])('draws %s with data-node and no placeholder', (widget) => {
    if (widget !== 'cmcp.helm') expect(WIDGETS[widget]).toBeDefined();
    const { container } = draw(n(widget, widget === 'canvas' ? { alt: 'x', ops: [] } : {}));
    expect(container.querySelector('[data-node="n"]')).not.toBeNull();
    expect(container.textContent).not.toContain(`[${widget}]`);
  });
});

describe('events', () => {
  it('list and table send the row', () => {
    const rows = [{ id: '7', name: 'sword' }];
    const list = draw(n('list', { rows, selectable: true }));
    fireEvent.click(screen.getByRole('option', { name: 'sword' }));
    expect(list.sent()).toEqual([['select', rows[0]]]);
    cleanup();
    const table = draw(
      n('table', { rows, columns: [{ key: 'name', title: 'Name' }] }, { on: { click: {} } }),
    );
    fireEvent.click(screen.getByText('sword'));
    expect(table.sent()).toEqual([['click', rows[0]]]);
  });

  it('input sends change and submit, a command line submit', () => {
    vi.useFakeTimers();
    const v = draw(n('input', { value: '', placeholder: 'name' }));
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'bo' } });
    act(() => void vi.advanceTimersByTime(400));
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(v.sent()).toEqual([
      ['change', 'bo'],
      ['submit', 'bo'],
    ]);
    vi.useRealTimers();
    cleanup();
    const cmd = draw(n('cmdline', { prompt: '>' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'look' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(cmd.sent()).toEqual([['submit', 'look']]);
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('select, toggle, tabs, tree, menu, radar and frame', () => {
    let v = draw(n('select', { options: ['Fire', 'Ice'], value: 'Fire' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } });
    expect(v.sent()).toEqual([['change', 'Ice']]);
    cleanup();
    v = draw(n('toggle', { text: 'Loot', value: false }));
    fireEvent.click(screen.getByRole('switch', { name: 'Loot' }));
    expect(v.sent()).toEqual([['change', true]]);
    cleanup();
    v = draw(
      n(
        'tabs',
        {},
        {
          children: [
            n('text', { label: 'A', value: 'one' }),
            { id: 'b', widget: 'text', props: { label: 'B', value: 'two' } },
          ],
        },
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'B' }));
    expect(screen.getByText('two')).toBeInTheDocument();
    expect(v.sent()).toEqual([['select', { id: 'b', index: 1, label: 'B' }]]);
    cleanup();
    v = draw(n('tree', { nodes: [{ id: 'a', text: 'Root', children: ['leaf'] }] }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand Root' }));
    fireEvent.click(screen.getByRole('button', { name: 'leaf' }));
    expect(v.sent()).toEqual([
      ['toggle', { id: 'a', expanded: true }],
      ['select', 'leaf'],
    ]);
    cleanup();
    v = draw(n('menu', { items: [{ label: 'Look', id: 'look' }] }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Look' }));
    expect(v.sent()).toEqual([['pick', 'look']]);
    cleanup();
    v = draw(n('radar', { contacts: [{ name: 'Bird', bearing: 90, range: 10 }] }));
    fireEvent.click(screen.getByRole('button', { name: /Bird/ }));
    expect(v.sent()[0][0]).toBe('pick');
    cleanup();
    v = draw(
      n('frame', { nav: [{ label: 'POWER', show: 'power' }], top: ['{ship}'], vars: { ship: 'Argo' } }),
    );
    expect(screen.getByText('Argo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'POWER' }));
    expect(v.sent()).toEqual([['select', 'power']]);
  });

  it('a dialog gives its buttons and fields', () => {
    const v = draw(
      n(
        'dialog',
        { buttons: ['OK', 'Cancel'] },
        { children: [{ id: 'i', widget: 'input', props: { value: 'x' } }] },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(v.sent()).toEqual([['done', { button: 'OK', values: { value: 'x', i: 'x' } }]]);
  });

  it('a workspace sends the keys of its map, a menu bar its command, an editor save', () => {
    let v = draw(n('workspace', { keymap: { 'Ctrl+S': 'save' } }));
    fireEvent.keyDown(screen.getByRole('region'), { key: 's', ctrlKey: true });
    expect(v.sent()).toEqual([['key', 'Ctrl+S']]);
    cleanup();
    v = draw(n('menubar', { menus: [{ label: '&File', items: [{ label: 'Save', cmd: 'save' }] }] }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'File' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Save' }));
    expect(v.sent()).toEqual([['command', 'save']]);
    cleanup();
    v = draw(n('editor', { value: 'a' }));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 's', metaKey: true });
    expect(v.sent()).toEqual([['save', 'a']]);
  });

  it('a right-click menu sends the item id', () => {
    const v = draw(n('text', { value: 'hi', menu: [{ label: 'Copy', id: 'copy' }] }));
    fireEvent.contextMenu(screen.getByText('hi'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
    expect(v.sent()).toEqual([['menu', 'copy']]);
  });
});

describe('layout, theme and safety', () => {
  it('reads the length units', () => {
    expect(cssLength('12c', 'x')?.css).toBe('96px');
    expect(cssLength('2c', 'y')?.css).toBe('32px');
    expect(cssLength('100%-20px', 'x')?.css).toBe('calc(100% - 20px)');
    expect(cssLength('-10c', 'x')).toMatchObject({ css: '-80px', fromEnd: true });
    expect(cssLength('2fr', 'x')).toBeUndefined();
    expect(cssLength('url(x)', 'x')).toBeUndefined();
    expect(childStyle(n('col', {}, { layout: { weight: 2 } }), 'row').flex).toBe('2 1 0px');
    expect(childStyle(n('col', {}, { layout: { w: '30%' } }), 'row').flex).toBe('0 4 30%');
    expect(childStyle(n('col', {}, { layout: { x: '4px', w: '-8px' } }), 'abs')).toMatchObject({
      left: '4px',
      right: '8px',
    });
  });

  it('hides what is hidden, not for this front, or show_if false', () => {
    for (const node of [
      n('text', { value: 'x' }, { layout: { hidden: true } }),
      n('text', { value: 'x' }, { layout: { only: ['tui'] } }),
      n('text', { value: 'x', show_if: false }),
      n('text', { value: 'x', variants: { gui: { visible: false } } }),
    ]) {
      expect(draw(node).container.innerHTML).toBe('');
      cleanup();
    }
  });

  it("sets a theme's roles, and only a state's for the plain theme", () => {
    const theme: WMTheme = {
      name: 'lcars',
      roles: { primary: '#ff9900', alert: 'url(http://x)' },
      states: { red: { primary: '#cc4444' } },
      inset: [],
      narrowInset: [],
    };
    expect(themeProps(theme, 'red').style).toEqual({ '--mw-primary': '#cc4444' });
    expect(themeProps({ ...theme, name: 'plain' }, 'normal').style).toEqual({});
  });

  it('never loads a URL a package names', () => {
    const { container } = draw(
      n(
        'col',
        {},
        {
          children: [
            { id: 'a', widget: 'image', props: { src: 'http://evil/a.png', alt: 'a' } },
            {
              id: 'b',
              widget: 'label',
              props: {
                text: 'b',
                style: { bg: 'url(http://evil/b)', css: { 'background-image': 'url(http://evil/c)' } },
              },
            },
          ],
        },
      ),
    );
    expect(container.innerHTML).not.toContain('evil');
  });

  it('takes pictures and widgets from the host', () => {
    const { container } = render(
      <ModelHostProvider
        host={{
          resolveImage: () => 'data:image/png;base64,AA==',
          renderWidget: (p, base) => (p.node.widget === 'editor' ? <div {...base}>mine</div> : undefined),
        }}
      >
        <NodeView
          node={n('image', { src: 'art/x.png', alt: 'x' })}
          tree="t"
          window="w"
          session="s"
          activate={() => undefined}
        />
        <NodeView
          node={{ id: 'e', widget: 'editor' }}
          tree="t"
          window="w"
          session="s"
          activate={() => undefined}
        />
      </ModelHostProvider>,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AA==');
    expect(screen.getByText('mine')).toHaveAttribute('data-node', 'e');
  });

  it('diffs by line', () => {
    expect(diffLines('a\nb\nc', 'a\nc\nd').map((l) => l.op + l.text)).toEqual([' a', '-b', ' c', '+d']);
  });
});
