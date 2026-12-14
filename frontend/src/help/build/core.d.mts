export const FRONT_END: string;
export const CLIENT_NAME: string;
export function filterFrontEnd(body: string, frontEnd: string): string;
export function compareVersions(a: string, b: string): number;
export function normalizeKey(s: string): string;
export function sectionId(section: string): string;
export function convertLinks(
  body: string,
  lookup: (name: string) => { id: string; title: string } | undefined,
  where: string,
): string;
export function buildHelp(o: {
  authoredFiles: ReadonlyArray<readonly [string, string]>;
  sharedFiles: ReadonlyArray<readonly [string, string]>;
  extra?: Record<string, string>;
  clientVersion?: string;
  /** 'gui' (desktop) or 'web': selects <!-- gui -->/<!-- web --> blocks and only: topics. */
  frontEnd?: string;
}): { topicsFile: unknown; indexFile: unknown };
