// How a package's screen is framed (waypointmu docs/adr/0006). The page is whatever the package
// brought, so nothing here trusts it: the frame gets no origin of the app's (no allow-same-origin:
// no reach into this window, its storage or its bindings), may not open windows, move this one or
// download, and the policy below, put in front of the page so it holds from the first byte, lets it
// load nothing and talk to nobody.

export const FRAME_SANDBOX = 'allow-scripts allow-forms'; // forms: submit events only (form-action 'none')

export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

// A package page may bring its own CSP meta written for a served origin; inside the frame the policy
// above is the boundary, so drop the page's meta (it would otherwise block the page's own inline UI).
const withoutPageCSP = (page: string): string =>
  page.replace(/<meta[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');

export const frameDocument = (page: string): string =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><meta name="referrer" content="no-referrer">\n${withoutPageCSP(page)}`;
