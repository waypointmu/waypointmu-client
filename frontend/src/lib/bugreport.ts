import { create } from 'zustand';
import type { BugReportExtras, BugReportFile, BugReportInfo } from '../api/types';
import type { DialogId } from '../state/stores';
import { redact } from './redact';

/**
 * Tools > Report a Bug (BugReportDialog.tsx; waypointmu docs/design/20-bug-reports.md). This file is
 * the part that is plain logic: the draft, the text of report.txt, the issue form's address and the
 * list of files. Nothing here sends anything: the Go side writes the zip the user confirmed, and the
 * browser opens the form.
 */

export type ShotTarget = 'window' | Exclude<DialogId, null | 'bugreport' | 'help'>;

/** What a screenshot can show: the whole window, or one dialog (opened for the capture, cropped to its frame). */
export const SHOT_TARGETS: readonly { id: ShotTarget; label: string }[] = [
  { id: 'window', label: 'The whole window' },
  { id: 'settings', label: 'Settings' },
  { id: 'worlds', label: 'Worlds' },
  { id: 'session', label: 'Connection Settings' },
  { id: 'squatters', label: 'Squatters' },
  { id: 'layouts', label: 'Layouts' },
  { id: 'libraries', label: 'Libraries' },
  { id: 'packages', label: 'Packages' },
  { id: 'mudletrepo', label: 'Mudlet Repository' },
  { id: 'scriptlog', label: 'Script Log' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'about', label: 'About' },
];

export interface BugDraft {
  summary: string;
  what: string;
  steps: string;
  expected: string;
  /** the Help > Diagnostics report goes in (on by default: it holds nothing secret and is shown in full) */
  includeDiag: boolean;
  /** the last day of the diagnostics log goes in (on by default, when there is one; shown in full) */
  includeDiagLog: boolean;
  /** the DevTools capture goes in (on by default only when DevTools was recording) */
  includeCapture: boolean;
  /** the attachments' defaults were set from what the client has (once per draft) */
  extrasDefaulted: boolean;
  /** the screenshot goes in (off until the user takes one, and the user can untick it) */
  includeShot: boolean;
  /** the screenshot as edited (crop, redactions burned in), a PNG data URL; null = none taken */
  shot: string | null;
  /** earlier states of the screenshot, for Undo */
  shotHistory: string[];
  shotTarget: ShotTarget;
  /** which step the dialog shows */
  step: 'describe' | 'attach' | 'review';
  /** a capture is under way: the dialog is closed while another dialog is shown for it */
  capturing: boolean;
}

export const emptyDraft = (): BugDraft => ({
  summary: '',
  what: '',
  steps: '',
  expected: '',
  includeDiag: true,
  includeDiagLog: true,
  includeCapture: false,
  extrasDefaulted: false,
  includeShot: false,
  shot: null,
  shotHistory: [],
  shotTarget: 'window',
  step: 'describe',
  capturing: false,
});

interface BugDraftStore {
  draft: BugDraft;
  set(p: Partial<BugDraft>): void;
  reset(): void;
}

/** The draft outlives the dialog: it closes while a dialog is captured, and comes back with everything typed. */
export const useBugDraft = create<BugDraftStore>((set) => ({
  draft: emptyDraft(),
  set: (p) => set((s) => ({ draft: { ...s.draft, ...p } })),
  reset: () => set({ draft: emptyDraft() }),
}));

/** The summary and what happened are needed; the rest is optional. */
export function describeComplete(d: BugDraft): boolean {
  return d.summary.trim() !== '' && d.what.trim() !== '';
}

const section = (title: string, body: string): string => `${title}\n${body.trim() || '-'}\n`;

/** report.txt: the description as typed (secret-looking values replaced), the build and the system. */
export function reportText(d: BugDraft, info: BugReportInfo, now: Date = new Date()): string {
  return [
    section('Summary', redact(d.summary, { network: false })),
    section('What happened', redact(d.what, { network: false })),
    section('Steps to reproduce', redact(d.steps, { network: false })),
    section('What I expected', redact(d.expected, { network: false })),
    section(
      'Build and system',
      `WaypointMU Client ${info.version}${info.commit && info.commit !== 'unknown' ? ` (${info.commit})` : ''}\n${info.os} ${info.arch}\nreported ${now.toISOString()}`,
    ),
  ].join('\n');
}

/** The zip's names for the diagnostics log and the DevTools capture (bugreport.go accepts these). */
export const DIAGLOG_FILE = 'diaglog.txt';
export const CAPTURE_FILE = 'devtools-capture.wpcap.zst';

/** The files of the zip, in order, exactly as the review step shows them. */
export function reportFiles(
  d: BugDraft,
  info: BugReportInfo,
  diagnostics: string,
  extras?: BugReportExtras | null,
  now?: Date,
): BugReportFile[] {
  const files: BugReportFile[] = [{ name: 'report.txt', text: reportText(d, info, now) }];
  if (d.includeDiag && diagnostics) files.push({ name: 'diagnostics.txt', text: diagnostics });
  if (d.includeDiagLog && extras?.diagLog) files.push({ name: DIAGLOG_FILE, text: extras.diagLog });
  if (d.includeCapture && extras?.capture) files.push({ name: CAPTURE_FILE, base64: extras.capture });
  if (d.includeShot && d.shot) files.push({ name: 'screenshot.png', base64: base64OfDataUrl(d.shot) });
  return files;
}

/** The attachments' defaults once the client says what it has: the log on when there is one, the capture on only while recording. */
export function extrasDefaults(x: BugReportExtras): Pick<BugDraft, 'includeDiagLog' | 'includeCapture' | 'extrasDefaulted'> {
  return { includeDiagLog: x.diagLog !== '', includeCapture: x.recording && x.capture !== '', extrasDefaulted: true };
}

export function base64OfDataUrl(url: string): string {
  const i = url.indexOf(',');
  return i >= 0 ? url.slice(i + 1) : url;
}

/** Bytes a file will take in the zip (before compression), for the review list. */
export function fileSize(f: BugReportFile): number {
  if (f.text !== undefined) return new TextEncoder().encode(f.text).length;
  const b = f.base64 ?? '';
  return Math.floor((b.length * 3) / 4) - (b.endsWith('==') ? 2 : b.endsWith('=') ? 1 : 0);
}

/** The longest issue address opened (as squatClient's walkthrough). */
export const BUG_URL_MAX = 1800;

export interface BugIssueFields {
  title: string;
  version: string;
  os: string;
  what: string;
  steps: string;
  expected: string;
}

/** The form's fields as they go into the address: the description is cut first, then the steps, then the title. */
export function bugIssueFields(d: BugDraft, info: BugReportInfo): BugIssueFields {
  const clean = (s: string): string => redact(s.trim(), { network: false });
  return {
    title: `[client] ${clean(d.summary) || 'problem report'}`,
    version: `${info.version}${info.commit && info.commit !== 'unknown' ? ` (${info.commit})` : ''}`,
    os: `${info.os} ${info.arch}`.trim(),
    what: clean(d.what),
    steps: clean(d.steps),
    expected: clean(d.expected),
  };
}

const enc = (kv: Record<string, string>): string =>
  Object.entries(kv)
    .filter(([, v]) => v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

/** https://github.com/<repo>/issues/new?template=bug-report.yml&title=...: every value encoded, the length capped. */
export function bugIssueUrl(d: BugDraft, info: BugReportInfo): string {
  const f = bugIssueFields(d, info);
  const base = `https://github.com/${info.repo}/issues/new?template=bug-report.yml&`;
  const make = (): string => base + enc({ ...f });
  let url = make();
  // shorten until it fits (the whole text is in report.txt): what is expected, then the steps, then
  // what happened, then the title; the version and OS stay
  for (const key of ['expected', 'steps', 'what', 'title'] as const) {
    while (url.length > BUG_URL_MAX && f[key].length > 0) {
      const cut = Math.max(8, Math.ceil((url.length - BUG_URL_MAX) / 3));
      // never leave half an emoji: encodeURIComponent throws on a lone surrogate
      f[key] = f[key].slice(0, Math.max(0, f[key].length - cut)).replace(/[\uD800-\uDBFF]$/, '');
      url = make();
    }
  }
  return url;
}

/** A rectangle in image pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The rectangle between two corners, clamped to the image. */
export function rectBetween(
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
  height: number,
): Rect {
  const cl = (v: number, m: number): number => Math.min(Math.max(Math.round(v), 0), m);
  const x0 = cl(Math.min(a.x, b.x), width);
  const y0 = cl(Math.min(a.y, b.y), height);
  const x1 = cl(Math.max(a.x, b.x), width);
  const y1 = cl(Math.max(a.y, b.y), height);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A dialog's frame in the captured image: its page rectangle scaled to the image's pixels (the capture is at the screen's density). */
export function frameInImage(frame: Rect, pageW: number, pageH: number, imgW: number, imgH: number): Rect {
  const sx = imgW / Math.max(pageW, 1);
  const sy = imgH / Math.max(pageH, 1);
  return rectBetween(
    { x: frame.x * sx, y: frame.y * sy },
    { x: (frame.x + frame.w) * sx, y: (frame.y + frame.h) * sy },
    imgW,
    imgH,
  );
}

/** Loads a data URL into an image element. */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('the screenshot could not be read'));
    img.src = url;
  });
}

/** A new PNG of the part of url inside r. */
export async function cropImage(url: string, r: Rect): Promise<string> {
  const img = await loadImage(url);
  const c = document.createElement('canvas');
  c.width = Math.max(1, r.w);
  c.height = Math.max(1, r.h);
  const g = c.getContext('2d');
  if (!g) throw new Error('no canvas');
  g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c.toDataURL('image/png');
}

/** A new PNG of url with r painted solid black into the pixels (not laid over them). */
export async function redactImage(url: string, r: Rect): Promise<string> {
  const img = await loadImage(url);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d');
  if (!g) throw new Error('no canvas');
  g.drawImage(img, 0, 0);
  g.fillStyle = '#000';
  g.fillRect(r.x, r.y, r.w, r.h);
  return c.toDataURL('image/png');
}
