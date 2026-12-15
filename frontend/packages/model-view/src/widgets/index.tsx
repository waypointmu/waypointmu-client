// The catalogue (waypointmu ui/catalogue*.go): widget name to component.
import type { ComponentType } from 'react';
import type { WidgetProps } from '../NodeView';
import * as c from './containers';
import * as t from './text';
import * as d from './data';
import * as i from './input';
import * as g from './graphics';
import * as tool from './tool';
import { Mud3d } from './mud3d';
import { MapCanvas } from './MapCanvas';

export const WIDGETS: Record<string, ComponentType<WidgetProps>> = {
  box: c.Box,
  row: c.Group,
  col: c.Group,
  grid: c.Group,
  stack: c.Group,
  tabs: c.Tabs,
  split: c.Split,
  scroll: c.Scroll,
  spacer: c.Spacer,
  separator: c.Separator,
  layer: c.Layer,
  frame: c.Frame,
  // "panel" is not in the catalogue; older trees name containers so
  panel: c.Group,
  textport: t.Textport,
  text: t.Text,
  rich: t.Rich,
  label: t.Label,
  console: t.Console,
  log: t.Log,
  heading: t.Heading,
  code: t.Code,
  badge: t.Badge,
  link: t.Link,
  notice: t.Notice,
  gauge: d.Gauge,
  meter: d.Meter,
  spark: d.Spark,
  graph: d.Spark,
  'bar-list': d.Table,
  list: d.Table,
  table: d.Table,
  tree: d.Tree,
  kv: d.Kv,
  button: i.Button,
  toggle: i.Toggle,
  select: i.Select,
  slider: i.Slider,
  input: i.Input,
  cmdline: i.CmdLine,
  menu: i.Menu,
  image: g.Image,
  canvas: g.Canvas,
  sprite: g.Sprite,
  mud3d: Mud3d,
  map: g.MapView,
  mapview: MapCanvas,
  elbow: g.Elbow,
  band: g.Band,
  radar: g.Radar,
  scene: g.Scene,
  menubar: tool.Menubar,
  statusbar: tool.Statusbar,
  editor: tool.Editor,
  diff: tool.Diff,
  workspace: tool.Workspace,
  dialog: tool.Dialog,
};

export const unknownWidget = c.Unknown;
