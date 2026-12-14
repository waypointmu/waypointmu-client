/**
 * The help window's topics, built from the help package (the "help" library, read at run time from the installed package
 * through the Go side: engine.ReadHelpPackage) and this client's own topics (src/help/topics, bundled). Pure: no file
 * system, so the window runs it at start and build-help.mjs runs it for the tests.
 *
 * buildHelp({ authoredFiles, sharedFiles, extra, clientVersion }) -> { topicsFile, indexFile }
 *   authoredFiles, sharedFiles: [fileName, text] pairs; extra: extra-aliases.json; clientVersion: this client's version.
 * Throws on a problem (an unknown link, a guard).
 */
import { checkTopics } from './guards.mjs';

const fail = (msg) => {
  throw new Error(`help: ${msg}`);
};

/** This client's front end and name in the help package's front-end key (only:, <!-- gui -->) and since:/until:. */
export const FRONT_END = 'gui';
export const CLIENT_NAME = 'waypointmu-client';

/** Keep the parts of a body for one front end: text outside <!-- tui -->/<!-- gui --> blocks and that front end's blocks. */
export function filterFrontEnd(body, frontEnd) {
  if (!body.includes('<!--')) return body;
  const out = [];
  let cur = '';
  for (const ln of body.split('\n')) {
    const m = /^\s*<!--\s*(tui|gui|web|end)\s*-->\s*$/i.exec(ln);
    if (m) {
      cur = m[1].toLowerCase() === 'end' ? '' : m[1].toLowerCase();
      continue;
    }
    if (!cur || cur === frontEnd) out.push(ln);
  }
  return out.join('\n');
}

const versionParts = (v) => {
  const s = String(v).replace(/^v/, '').split(/[-+]/)[0];
  const p = s.split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
  return p.some(Number.isNaN) ? null : p;
};

/** -1, 0 or 1; a version that does not parse counts as the newest. */
export function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  if (!pa || !pb) return !pa && !pb ? 0 : !pa ? 1 : -1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** A topic is for this client when it is not only: tui and since <= version < until for this client's name. */
function forThisClient(meta, clientVersion, frontEnd) {
  if (meta.only && meta.only.toLowerCase() !== frontEnd) return false;
  if (!clientVersion || !versionParts(clientVersion)) return true; // a development build shows every version's topics
  const mine = (v) => {
    for (const part of (v ?? '').split(',')) {
      const [name, ver] = part.trim().split(/\s+/);
      if (name === CLIENT_NAME && ver) return ver;
    }
    return '';
  };
  const since = mine(meta.since);
  const until = mine(meta.until);
  if (since && compareVersions(clientVersion, since) < 0) return false;
  if (until && compareVersions(clientVersion, until) >= 0) return false;
  return true;
}

// ---------------------------------------------------------------- helpers

/** Alias/lookup normalisation. Keep identical to normalizeKey() in src/help/lookup.ts. */
export const normalizeKey = (s) =>
  s.toLowerCase().trim().replace(/^\/+/, '').replace(/\(\)$/, '').replace(/\s+/g, ' ');

const plain = (s) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const slugify = (s) =>
  plain(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';

function parseFrontMatter(text, where) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) fail(`${where}: missing front matter`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) fail(`${where}: bad front matter line "${line}"`);
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

const list = (v) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** Scan headings outside code fences; returns [{line, level, raw}]. */
function scanHeadings(lines) {
  const out = [];
  let fence = null;
  lines.forEach((ln, i) => {
    const f = FENCE.exec(ln);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1] === fence) fence = null;
      return;
    }
    if (fence) return;
    const h = HEADING.exec(ln);
    if (h) out.push({ line: i, level: h[1].length, raw: h[2] });
  });
  return out;
}

/** Unique anchor ids for a page, in document order. */
function anchorize(heads) {
  const seen = new Map();
  return heads.map((h) => {
    const base = slugify(h.raw);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { id: n === 1 ? base : `${base}-${n}`, text: plain(h.raw), level: h.level, line: h.line };
  });
}

/** Search entries and the heading list for one topic body. */
function analyse(topic) {
  const lines = topic.body.split('\n');
  const heads = anchorize(scanHeadings(lines));
  topic.headings = heads.map(({ id, text, level }) => ({ id, text, level }));

  const entries = [];
  const add = (anchor, kind, text) => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t) entries.push([topic.id, anchor, kind, t]);
  };
  add('', 't', topic.title);
  for (const h of heads) add(h.id, 'h', h.text);
  if (topic.keywords.length) add('', 'k', topic.keywords.join(' '));
  for (const a of topic.aliases) add('', 'k', a);

  let anchor = '';
  let fence = null;
  let fenceBuf = [];
  let para = [];
  const flush = () => {
    if (para.length) add(anchor, 'b', plain(para.join(' ')));
    para = [];
  };
  const headAt = new Map(heads.map((h) => [h.line, h]));
  lines.forEach((ln, i) => {
    const f = FENCE.exec(ln);
    if (f) {
      if (!fence) {
        flush();
        fence = f[1];
        fenceBuf = [];
      } else if (f[1] === fence) {
        add(anchor, 'b', fenceBuf.join(' '));
        fence = null;
      }
      return;
    }
    if (fence) {
      fenceBuf.push(ln.trim());
      return;
    }
    const h = headAt.get(i);
    if (h) {
      flush();
      anchor = h.id;
      return;
    }
    if (!ln.trim()) return flush();
    if (/^\s*\|/.test(ln)) {
      flush();
      if (!/^\s*\|[\s|:-]+\|?\s*$/.test(ln)) add(anchor, 'b', plain(ln.replace(/\|/g, ' ')));
      return;
    }
    if (/^\s*([*-]|\d+\.)\s/.test(ln)) flush();
    para.push(ln.replace(/^\s*([*-]|\d+\.)\s+/, '').trim());
  });
  flush();
  return entries;
}

// ---------------------------------------------------------------- shared topics

/** The sections of the shared help, in order (keep in step with SectionOrder in the help module). */
const SECTIONS = [
  'Start here',
  'Using the client',
  'Remote access',
  'Commands',
  'Scripting language',
  'Functions',
  'Library',
  'Lua and JavaScript',
  'Console protocol',
  'Layouts and graphics',
  'Reference',
  'About',
];
/** Section pages come after this client's own top-level topics. */
const SECTION_ORDER_BASE = 50;

export const sectionId = (section) => `section/${slugify(section)}`;

/** A shared name: commands keep their slash ("/def"), functions their parentheses ("strlen()"). */
const nameKind = (n) => (n.startsWith('/') ? 'command' : n.endsWith('()') ? 'function' : 'name');

/** Parse a help package topic file (the help package's format), for this client: null when it is not for it. */
function parseShared(file, text, clientVersion, frontEnd) {
  const { meta, body: raw } = parseFrontMatter(text, `shared/${file}`);
  const id = file.replace(/\.md$/, '');
  if (!meta.title) fail(`shared/${file}: title is required`);
  if (!meta.section) fail(`shared/${file}: section is required`);
  if (meta.help && /^(no|false|off|0)$/i.test(meta.help)) return null;
  if (!forThisClient(meta, clientVersion, frontEnd)) return null;
  const body = filterFrontEnd(raw, frontEnd);
  // the body starts with "# Title": the window shows the title itself
  const lines = body.replace(/^\n+/, '').split('\n');
  if (/^# /.test(lines[0] ?? '')) lines.shift();
  const names = list(meta.topics).map((n) => n.toLowerCase().replace(/\s+/g, ' '));
  for (const n of [id, meta.title.toLowerCase()]) if (!names.includes(n)) names.push(n);
  return {
    id,
    title: meta.title,
    section: meta.section,
    parent: sectionId(meta.section),
    order: Number(meta.order ?? 100),
    keywords: [],
    aliases: [],
    names,
    source: 'shared',
    only: Boolean(meta.only),
    body: lines.join('\n').trim(),
  };
}

const WIKILINK = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;

/** Rewrite [[Title]] and [[text|name]] links (outside code) as help: links, resolving names with lookup. */
export function convertLinks(body, lookup, where) {
  let fence = null;
  return body
    .split('\n')
    .map((ln) => {
      const f = FENCE.exec(ln);
      if (f) {
        if (!fence) fence = f[1];
        else if (f[1] === fence) fence = null;
        return ln;
      }
      if (fence) return ln;
      // leave inline code alone
      return ln
        .split(/(`[^`]*`)/)
        .map((part) =>
          part.startsWith('`')
            ? part
            : part.replace(WIKILINK, (_m, a, b) => {
                const text = a.trim();
                const target = (b ?? a).trim();
                const t = lookup(target);
                if (!t) fail(`${where}: link to unknown topic "${target}"`);
                return `[${b ? text : t.title === target ? t.title : text}](help:${t.id})`;
              }),
        )
        .join('');
    })
    .join('\n');
}

// ---------------------------------------------------------------- main

export function buildHelp({ authoredFiles, sharedFiles, extra = {}, clientVersion = '', frontEnd = 'gui' }) {
  const topics = [];
  for (const [f, raw] of [...authoredFiles].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const { meta, body } = parseFrontMatter(raw.replace(/\r\n/g, '\n'), f);
    const id = f.replace(/\.md$/, '').replace(/__/g, '/');
    if (!meta.title) fail(`${f}: title is required`);
    if (/^# /m.test(body.replace(/```[\s\S]*?```/g, '')))
      fail(`${f}: do not use a level-1 heading; the title comes from front matter`);
    topics.push({
      id,
      title: meta.title,
      parent: meta.parent ?? '',
      order: Number(meta.order ?? 100),
      keywords: list(meta.keywords),
      aliases: list(meta.aliases).map(normalizeKey),
      rawAliases: meta.aliases ?? '',
      source: 'authored',
      body: filterFrontEnd(body.trim(), frontEnd),
    });
  }

  const authoredIds = new Set(topics.map((t) => t.id));
  let shared = [...sharedFiles]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([f, raw]) => parseShared(f, raw.replace(/\r\n/g, '\n'), clientVersion, frontEnd))
    .filter(Boolean);
  // a topic of this client with the same id replaces the shared one
  shared = shared.filter((t) => !authoredIds.has(t.id));

  // names -> shared topic, as the help module's Lookup resolves them: a topic marked only: may take a name of a topic for
  // both front ends (it is set after them)
  const byName = new Map();
  for (const t of [...shared.filter((x) => !x.only), ...shared.filter((x) => x.only)])
    for (const n of t.names) {
      const cur = byName.get(n);
      if (cur && cur !== t && cur.only === t.only)
        fail(`shared name "${n}" belongs to ${cur.id} and ${t.id}`);
      byName.set(n, t);
    }
  // this client's topics answer the names shared pages link to ([[client]], [[keys]], [[install]]) through their aliases and ids
  const authoredByKey = new Map();
  for (const t of topics) {
    authoredByKey.set(t.id, t);
    authoredByKey.set(normalizeKey(t.title), t);
    for (const a of t.aliases) authoredByKey.set(a, t);
  }
  const lookupName = (raw) => {
    const n = raw.toLowerCase().trim().replace(/\s+/g, ' ');
    const bare = n.replace(/\(\)$/, '').replace(/^\//, '');
    for (const c of [
      n,
      n.replace(/-/g, ' '),
      n.replace(/_/g, '-'),
      n.replace(/^\//, ''),
      `/${n}`,
      n.replace(/\(\)$/, ''),
      `${n}()`,
      `${bare}()`,
    ]) {
      if (byName.has(c)) return byName.get(c);
    }
    return authoredByKey.get(normalizeKey(raw));
  };
  for (const t of shared) t.body = convertLinks(t.body, lookupName, `shared/${t.id}.md`);

  // one page per section, listing its topics
  const sectionPages = [];
  SECTIONS.forEach((sec, i) => {
    const kids = shared
      .filter((t) => t.section === sec)
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
    if (!kids.length) return;
    sectionPages.push({
      id: sectionId(sec),
      title: sec,
      parent: '',
      order: SECTION_ORDER_BASE + i,
      keywords: [],
      aliases: [],
      source: 'shared',
      body: kids.map((k) => `* [${k.title}](help:${k.id})`).join('\n'),
    });
  });
  for (const t of shared)
    if (!SECTIONS.includes(t.section)) fail(`shared/${t.id}.md: unknown section "${t.section}"`);

  const ids = new Set([...topics, ...shared, ...sectionPages].map((t) => t.id));
  if (ids.size !== topics.length + shared.length + sectionPages.length) fail('duplicate topic ids');
  for (const t of [...topics, ...shared])
    if (t.parent && !ids.has(t.parent)) fail(`${t.id}: unknown parent ${t.parent}`);

  // this client's topics first (by order, then id), then the section pages, then the shared topics in section order
  const authored = topics.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const rank = (t) => SECTIONS.indexOf(t.section);
  const sharedSorted = shared.sort(
    (a, b) => rank(a) - rank(b) || a.order - b.order || a.title.localeCompare(b.title),
  );
  const sorted = [...authored, ...sectionPages, ...sharedSorted];

  const entries = [];
  for (const t of sorted) {
    if (t.source === 'shared' && t.names) t.keywords = t.names.filter((n) => n !== t.id);
    entries.push(...analyse(t));
  }

  const problems = checkTopics(sorted);
  if (problems.length) fail(`help content guards failed:\n  ${problems.join('\n  ')}`);

  // alias map: this client's front matter > extra-aliases.json > shared names (a plain name over a command over a
  // function: "hook" is the Hooks page, "echo" the /echo command) > id/title, which are resolved at runtime
  const aliases = {};
  const KIND_RANK = { name: 3, command: 2, function: 1 };
  const sharedRank = new Map();
  for (const t of sharedSorted) {
    for (const n of t.names) {
      const k = normalizeKey(n);
      if (!k) continue;
      const r = KIND_RANK[nameKind(n)];
      if ((sharedRank.get(k) ?? 0) < r) {
        sharedRank.set(k, r);
        aliases[k] = t.id;
      }
    }
  }
  for (const [k, v] of Object.entries(extra)) {
    if (k.startsWith('_')) continue;
    if (!ids.has(v)) fail(`extra-aliases.json: ${k} -> unknown topic ${v}`);
    aliases[normalizeKey(k)] = v;
  }
  for (const t of authored) for (const a of t.aliases) aliases[a] = t.id;
  const sortedAliases = Object.fromEntries(Object.entries(aliases).sort((a, b) => a[0].localeCompare(b[0])));

  // command map: "/name" typed with its slash finds the command's page even where the bare name is another topic
  const commands = {};
  for (const t of sharedSorted)
    for (const n of t.names) if (nameKind(n) === 'command') commands[normalizeKey(n)] = t.id;
  for (const t of authored)
    for (const a of list(t.rawAliases ?? '')) if (a.startsWith('/')) commands[normalizeKey(a)] = t.id;
  const sortedCommands = Object.fromEntries(
    Object.entries(commands).sort((a, b) => a[0].localeCompare(b[0])),
  );

  const topicsFile = {
    aliases: sortedAliases,
    commands: sortedCommands,
    topics: sorted.map((t) => ({
      id: t.id,
      title: t.title,
      parent: t.parent,
      order: t.order,
      keywords: t.keywords,
      aliases: t.aliases,
      source: t.source,
      headings: t.headings,
      body: t.body,
    })),
  };
  return { topicsFile, indexFile: { entries } };
}
