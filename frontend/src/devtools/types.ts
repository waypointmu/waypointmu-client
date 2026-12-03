// The engine's devtools hub messages (waypointmu devtools package; docs/design/17-devtools.md).

export interface Value {
  type: string;
  text: string;
  children?: Field[];
  more?: number;
}
export interface Field {
  key: string;
  value: Value;
}
export interface StackFrame {
  func?: string;
  file?: string;
  line?: number;
}
export interface ScriptError {
  message: string;
  stack?: StackFrame[];
}
export interface Result {
  lang: string;
  session: string;
  code: string;
  values?: Value[];
  error?: ScriptError;
  micros: number;
}
export interface Frame {
  seq: number;
  t: number;
  session: string;
  dir: 'in' | 'out';
  kind: 'text' | 'cmd' | 'neg' | 'sb' | 'mccp' | 'note';
  cmd?: string;
  opt?: number;
  optName?: string;
  proto?: string;
  name?: string;
  value?: unknown;
  text?: string;
  raw?: string; // base64
  wire?: number;
  on?: boolean;
  cmcp?: boolean;
  redacted?: boolean;
  len?: number;
}
export interface EventEntry {
  seq: number;
  t: number;
  session?: string;
  name: string;
  source?: string;
  args?: Value[];
}
export interface LogEntry {
  seq: number;
  t: number;
  session?: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  source?: string;
  owner?: string;
  text: string;
  stack?: StackFrame[];
  result?: Result;
}
export interface OptionState {
  opt: number;
  optName: string;
  us: boolean;
  them: boolean;
}
export interface SessionInfo {
  name: string;
  options?: OptionState[];
  bytes: [number, number];
  wire: number;
}
export interface Msg {
  t: 'net' | 'event' | 'log' | 'clear' | 'state';
  net?: Frame;
  event?: EventEntry;
  log?: LogEntry;
  panel?: string;
  session?: SessionInfo;
  recording?: boolean;
}
export interface Snapshot {
  net: Frame[] | null;
  events: EventEntry[] | null;
  logs: LogEntry[] | null;
  sessions: SessionInfo[] | null;
  langs: string[] | null;
  recording: boolean;
  dropped: number;
}
