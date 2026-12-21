/**
 * Section Tool Group - move/copy/replace whole sections by heading path,
 * so section text never passes through the model.
 */

import { z } from 'zod';
import { UserError } from 'fastmcp';
import { errorMessage } from '../utils/error-message.js';
import { tiptapClient, parseHeadings, createFenceTracker } from '../tiptap/client.js';
import { requireParams, type RequiredParams } from './validate.js';

const REQUIRED: RequiredParams = {
  get: ['path'],
  replace_body: ['path', 'text'],
  delete: ['path'],
  move: ['path'],
  duplicate: ['path'],
  swap: ['path', 'with'],
  rename: ['path', 'newTitle'],
  concat: ['fromDocumentIds'],
  split_by_heading: []
};

const MAX_GET_CHARS = 8000;

type Heading = { line: number; level: number; text: string };
/** 1-based inclusive line range of a section (heading line first). */
type Section = { start: number; end: number; level: number; heading: string };

const inputSchema = z.object({
  documentId: z.string(),
  operation: z.enum([
    'get',
    'replace_body',
    'delete',
    'move',
    'duplicate',
    'swap',
    'rename',
    'concat',
    'split_by_heading'
  ]),
  path: z.string().optional(),
  text: z.string().optional(),
  bodyOnly: z.boolean().optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  atEnd: z.boolean().optional(),
  toDocumentId: z.string().optional(),
  newTitle: z.string().optional(),
  with: z.string().optional(),
  fromDocumentIds: z.array(z.string()).optional(),
  level: z.number().optional(),
  idPrefix: z.string().optional(),
  fixLinks: z.boolean().optional()
});
type Args = Required<z.infer<typeof inputSchema>>; // required params are checked by requireParams at runtime

const norm = (s: string) => s.trim().toLowerCase();
const linesOf = (id: string) => tiptapClient.getContent(id, 'text').split('\n');
const save = (id: string, lines: string[]) => tiptapClient.setContent(id, lines.join('\n'), 'text');
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });

function ancestorsMatch(toc: Heading[], index: number, parents: string[]): boolean {
  let level = toc[index].level;
  let j = index - 1;
  for (let i = parents.length - 1; i >= 0; i--) {
    while (j >= 0 && toc[j].level >= level) j--;
    if (j < 0 || norm(toc[j].text) !== parents[i]) return false;
    level = toc[j].level;
  }
  return true;
}

function matchPath(toc: Heading[], path: string): number[] {
  const parts = path.split('>').map(norm);
  const last = parts.pop();
  const hits = toc.flatMap((h, i) =>
    norm(h.text) === last && ancestorsMatch(toc, i, parts) ? [i] : []
  );
  if (hits.length > 0 || parts.length === 0) return hits;
  // The heading text itself may contain '>' (e.g. "Use <T>"): retry as a literal heading.
  return toc.flatMap((h, i) => (norm(h.text) === norm(path) ? [i] : []));
}

function nearestHeadings(toc: Heading[], path: string): string {
  const words = new Set(
    norm(path)
      .split(/[\s>]+/)
      .filter(Boolean)
  );
  const scored = toc
    .map((h) => ({
      h,
      score: norm(h.text)
        .split(/\s+/)
        .filter((w) => words.has(w)).length
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  return scored.map(({ h }) => `  L${h.line} ${h.text}`).join('\n');
}

function resolve(documentId: string, path: string): Section {
  const toc = tiptapClient.getTableOfContents(documentId);
  const hits = matchPath(toc, path);
  if (hits.length === 0) {
    const near = nearestHeadings(toc, path);
    throw new UserError(
      `heading not found: "${path}"${near ? `\nNearest headings:\n${near}` : ''}`
    );
  }
  if (hits.length > 1) {
    const list = hits.map((i) => `  L${toc[i].line} ${toc[i].text}`).join('\n');
    throw new UserError(
      `${hits.length} headings match "${path}"; use 'Parent > Child' to disambiguate:\n${list}`
    );
  }
  const heading = toc[hits[0]];
  const next = toc.slice(hits[0] + 1).find((h) => h.level <= heading.level);
  const end = next ? next.line - 1 : linesOf(documentId).length;
  return { start: heading.line, end, level: heading.level, heading: heading.text };
}

const sectionLines = (id: string, s: Section) => linesOf(id).slice(s.start - 1, s.end);
const describe = (s: Section) => `'${s.heading}'`;

/** Line at which text inserted before/after `ref` (or at the end) lands, in original numbering. */
function insertionLine(
  documentId: string,
  args: { before?: string; after?: string; atEnd?: boolean }
): number {
  if (args.before) return resolve(documentId, args.before).start;
  if (args.after) return resolve(documentId, args.after).end + 1;
  if (args.atEnd) {
    const lines = linesOf(documentId);
    return lines[lines.length - 1] === '' ? lines.length : lines.length + 1;
  }
  throw new UserError('specify before, after or atEnd');
}

const trimBlankEnd = (lines: string[]) => {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === '') end--;
  return lines.slice(0, end);
};

/** Joins line groups with exactly one blank line between non-empty groups (no doubled blanks). */
function joinChunks(...parts: string[][]): string[] {
  const kept = parts.map(trimBlankEnd).filter((p) => p.length > 0);
  return kept.flatMap((p, i) => (i === 0 ? p : ['', ...p]));
}

function insertAt(lines: string[], line: number, chunk: string[]): string[] {
  return joinChunks(lines.slice(0, line - 1), chunk, lines.slice(line - 1));
}

function get(args: Args) {
  const section = resolve(args.documentId, args.path);
  const all = sectionLines(args.documentId, section);
  const text = (args.bodyOnly ? all.slice(1) : all).join('\n');
  const body = text.length > MAX_GET_CHARS ? `${text.slice(0, MAX_GET_CHARS)}\n[truncated]` : text;
  return reply(body);
}

function replaceBody(args: Args) {
  const s = resolve(args.documentId, args.path);
  const lines = linesOf(args.documentId);
  const body = args.text === '' ? [] : args.text.replace(/\n+$/, '').split('\n');
  save(args.documentId, [...lines.slice(0, s.start), ...body, ...lines.slice(s.end)]);
  return reply(`replaced body of ${describe(s)} (${body.length} lines)`);
}

function remove(args: Args) {
  const s = resolve(args.documentId, args.path);
  const lines = linesOf(args.documentId);
  save(args.documentId, [...lines.slice(0, s.start - 1), ...lines.slice(s.end)]);
  return reply(`deleted ${describe(s)} (${s.end - s.start + 1} lines)`);
}

function assertNotInside(documentId: string, s: Section, args: Args) {
  const ref = args.before ?? args.after;
  if (!ref) return;
  const target = resolve(documentId, ref);
  if (target.start >= s.start && target.start <= s.end) {
    throw new UserError(`cannot move ${describe(s)} into or after itself`);
  }
}

function placement(args: Args): string {
  const where = args.before
    ? `before '${args.before}'`
    : args.after
      ? `after '${args.after}'`
      : 'at end';
  return args.toDocumentId ? `${where} in '${args.toDocumentId}'` : where;
}

function moveAcrossDocuments(args: Args, s: Section) {
  const { documentId, toDocumentId } = args;
  const before = { from: linesOf(documentId), to: linesOf(toDocumentId) };
  const chunk = before.from.slice(s.start - 1, s.end);
  const line = insertionLine(toDocumentId, args);
  try {
    save(toDocumentId, insertAt(before.to, line, chunk));
    save(documentId, joinChunks(before.from.slice(0, s.start - 1), before.from.slice(s.end)));
  } catch (error) {
    save(toDocumentId, before.to);
    save(documentId, before.from);
    throw error;
  }
  return reply(`moved ${describe(s)} (${chunk.length} lines) -> ${placement(args)}`);
}

function move(args: Args) {
  const { documentId, toDocumentId } = args;
  const s = resolve(documentId, args.path);
  if (toDocumentId && toDocumentId !== documentId) return moveAcrossDocuments(args, s);
  const line = insertionLine(documentId, args);
  assertNotInside(documentId, s, args);
  const lines = linesOf(documentId);
  const count = s.end - s.start + 1;
  const chunk = lines.slice(s.start - 1, s.end);
  const rest = [...lines.slice(0, s.start - 1), ...lines.slice(s.end)];
  const adjusted = line > s.end ? line - count : line;
  save(documentId, insertAt(rest, adjusted, chunk));
  return reply(`moved ${describe(s)} (${count} lines) -> ${placement(args)}`);
}

function retitle(chunk: string[], newTitle: string | undefined): string[] {
  if (!newTitle) return chunk;
  const hashes = chunk[0].match(/^#+/)?.[0] ?? '#';
  return [`${hashes} ${newTitle}`, ...chunk.slice(1)];
}

function duplicate(args: Args) {
  const { documentId, toDocumentId } = args;
  const s = resolve(documentId, args.path);
  const chunk = retitle(sectionLines(documentId, s), args.newTitle);
  const target = toDocumentId ?? documentId;
  const sameDoc = target === documentId;
  if (sameDoc && !args.newTitle) {
    throw new UserError('duplicate within the same document requires newTitle');
  }
  const place = sameDoc && !args.before && !args.after && !args.atEnd ? { after: args.path } : args;
  const line = insertionLine(target, place);
  save(target, insertAt(linesOf(target), line, chunk));
  return reply(
    `duplicated ${describe(s)} (${chunk.length} lines) -> ${sameDoc ? '' : `'${target}' `}L${line}-${line + chunk.length - 1}`
  );
}

function swap(args: Args) {
  const { documentId } = args;
  const a = resolve(documentId, args.path);
  const b = resolve(documentId, args.with);
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  if (first.end >= second.start) throw new UserError('cannot swap nested or identical sections');
  const lines = linesOf(documentId);
  save(
    documentId,
    joinChunks(
      lines.slice(0, first.start - 1),
      lines.slice(second.start - 1, second.end),
      lines.slice(first.end, second.start - 1),
      lines.slice(first.start - 1, first.end),
      lines.slice(second.end)
    )
  );
  return reply(`swapped ${describe(a)} and ${describe(b)}`);
}

const slugBase = (text: string) =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

/** GitHub-style anchors for every heading; duplicates get -1, -2 skipping other headings' own slugs. */
function slugs(texts: string[]): string[] {
  const bases = texts.map(slugBase);
  const own = new Set(bases);
  const used = new Set<string>();
  return bases.map((base) => {
    let candidate = base;
    for (let n = 1; used.has(candidate) || (candidate !== base && own.has(candidate)); n++) {
      candidate = `${base}-${n}`;
    }
    used.add(candidate);
    return candidate;
  });
}

const ANCHOR_LINK = /\]\(#([^)\s]*)\)/g;
const REF_DEFINITION = /^(\s{0,3}\[[^\]]+\]:\s*)#(\S+)/;

function rewriteLine(line: string, renames: Map<string, string>, hit: () => void): string {
  const swap = (m: string, slug: string, make: (s: string) => string): string => {
    const next = renames.get(slug);
    if (next === undefined) return m;
    hit();
    return make(next);
  };
  const def = REF_DEFINITION.exec(line);
  if (def) return swap(line, def[2], (n) => line.replace(REF_DEFINITION, `$1#${n}`));
  const parts = line.split(/((`+)[\s\S]*?\2)/);
  return parts
    .map((part, i) =>
      i % 3 === 0
        ? part.replace(ANCHOR_LINK, (m, slug: string) => swap(m, slug, (n) => `](#${n})`))
        : i % 3 === 1
          ? part
          : ''
    )
    .join('');
}

function rewriteLinks(lines: string[], renames: Map<string, string>): [string[], number] {
  let count = 0;
  const fence = createFenceTracker();
  const out = lines.map((line) =>
    fence.isCode(line) ? line : rewriteLine(line, renames, () => count++)
  );
  return [out, count];
}

function rename(args: Args) {
  const { documentId, newTitle } = args;
  if (/[\r\n]/.test(newTitle)) throw new UserError('newTitle must be a single line');
  const s = resolve(documentId, args.path);
  const lines = linesOf(documentId);
  const headings = parseHeadings(lines);
  const target = headings.findIndex((h) => h.index === s.start - 1);
  const before = slugs(headings.map((h) => h.text));
  const renamed = lines.map((l, i) =>
    i === s.start - 1 ? `${'#'.repeat(s.level)} ${newTitle}` : l
  );
  const after = slugs(headings.map((h, i) => (i === target ? newTitle : h.text)));
  let links = 0;
  let result = renamed;
  if (args.fixLinks !== false) {
    const map = new Map<string, string>();
    before.forEach((slug, i) => slug !== after[i] && map.set(slug, after[i]));
    [result, links] = rewriteLinks(renamed, map);
  }
  save(documentId, result);
  return reply(`renamed '${s.heading}' -> '${newTitle}' (${links} links updated)`);
}

function concat(args: Args) {
  const trimEnd = (lines: string[]) => lines.join('\n').replace(/\n+$/, '');
  const parts = [trimEnd(linesOf(args.documentId))];
  for (const id of args.fromDocumentIds) parts.push(trimEnd(linesOf(id)));
  tiptapClient.setContent(args.documentId, parts.join('\n\n'), 'text');
  return reply(`appended ${args.fromDocumentIds.length} document(s) to '${args.documentId}'`);
}

function assertCanCreate(ids: string[]) {
  const existing = new Set(tiptapClient.listDocuments());
  const taken = ids.filter((id) => existing.has(id));
  if (taken.length > 0) throw new UserError(`document id(s) already exist: ${taken.join(', ')}`);
  const maxDocs = Number(process.env.TIPTAP_MAX_DOCUMENTS) || 50;
  if (existing.size + ids.length > maxDocs) {
    throw new UserError(`splitting would exceed the document limit (${maxDocs})`);
  }
}

function splitByHeading(args: Args) {
  const { documentId } = args;
  const level = args.level ?? 1;
  const lines = linesOf(documentId);
  const toc = tiptapClient.getTableOfContents(documentId);
  const starts = toc.filter((h) => h.level === level);
  if (starts.length === 0) throw new UserError(`no level-${level} headings in '${documentId}'`);
  const prefix = args.idPrefix ?? documentId;
  const ids = starts.map((_, n) => `${prefix}-${n + 1}`);
  assertCanCreate(ids);
  const created: string[] = [];
  try {
    starts.forEach((h, n) => {
      const next = toc.slice(toc.indexOf(h) + 1).find((x) => x.level <= level);
      const end = next ? next.line - 1 : lines.length;
      tiptapClient.createDocument(ids[n], lines.slice(h.line - 1, end).join('\n'));
      created.push(ids[n]);
    });
  } catch (error) {
    created.forEach((id) => tiptapClient.deleteDocument(id));
    throw error;
  }
  const skipped = trimBlankEnd(lines.slice(0, starts[0].line - 1)).length;
  const note = skipped > 0 ? `; skipped ${skipped} preamble line(s) before the first heading` : '';
  return reply(`created ${created.length} documents: ${created.join(', ')}${note}`);
}

const OPERATIONS: Record<string, (args: Args) => ReturnType<typeof reply>> = {
  get,
  replace_body: replaceBody,
  delete: remove,
  move,
  duplicate,
  swap,
  rename,
  concat,
  split_by_heading: splitByHeading
};

export const sectionTool = {
  name: 'section',
  description: `Move/copy/replace whole sections by heading path ('Parent > Child', case-insensitive) without sending their text. Operations:
get: Requires: path. Optional: bodyOnly.
replace_body: keep heading, replace body. Requires: path, text.
delete: Requires: path.
move: Requires: path + one of before/after (heading path) or atEnd. Optional: toDocumentId (then before/after/atEnd refer to that doc).
duplicate: like move, default after the original. Optional: newTitle.
swap: Requires: path, with.
rename: Requires: path, newTitle. Optional: fixLinks (default true, rewrites #anchors).
concat: append documents. Requires: fromDocumentIds.
split_by_heading: one new doc per heading. Optional: level (default 1), idPrefix. Ids: <prefix>-<n>.`,

  inputSchema,

  handler: async (args: Args) => {
    requireParams('section', args, REQUIRED);
    try {
      return OPERATIONS[args.operation](args);
    } catch (error) {
      throw new UserError(`Error in section.${args.operation}: ${errorMessage(error)}`);
    }
  }
};
