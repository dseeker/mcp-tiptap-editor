/** Bulk find/replace with dry-run preview and token-bound commit. */
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { UserError } from 'fastmcp';
import { tiptapClient } from '../tiptap/client.js';
import { buildRegex, escapeRegex } from './search.js';

const MAX_MATCHES = 10_000;
const MAX_TOKENS = 20;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const SAMPLE_RADIUS = 30;

export interface BulkSpec {
  pattern: string;
  replacement: string;
  regex: boolean;
  caseSensitive: boolean;
  within?: string;
}

interface Hit {
  line: number; // 1-based
  index: number; // 0-based column
  length: number;
  replacement: string;
  lineText: string;
}

interface Stored {
  documentId: string;
  spec: BulkSpec;
  rev: number;
  hash: string;
  createdAt: number;
}

const previews = new Map<string, Stored>();

const REGEX_TIMEOUT_MS = 300;
// Match + capture-group expansion both run inside the vm so no user regex executes unguarded.
const SCAN_SCRIPT = `(function(){
  var re = new RegExp(pattern, flags), out = [];
  function expand(m) {
    if (!isRegex) return template;
    return template.replace(/\\$(\\d{1,2}|&|\\$)/g, function(whole, key) {
      if (key === '$') return '$';
      if (key === '&') return m[0];
      var g = m[Number(key)];
      return Number(key) < m.length ? (g === undefined ? '' : g) : whole;
    });
  }
  for (var i = 0; i < lines.length; i++) {
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(lines[i])) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push(i, m.index, m[0].length, expand(m));
      if (out.length >= limit * 4) return out;
    }
  }
  return out;
})()`;

function runBulkScan(lines: string[], matcher: RegExp, spec: BulkSpec): Array<string | number> {
  const sandbox = {
    lines,
    pattern: matcher.source,
    flags: matcher.flags,
    limit: MAX_MATCHES + 1,
    template: spec.replacement,
    isRegex: spec.regex
  };
  try {
    return Array.from(
      vm.runInNewContext(SCAN_SCRIPT, sandbox, { timeout: REGEX_TIMEOUT_MS }) as Array<
        string | number
      >
    );
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new UserError('regex timed out; simplify the pattern');
    }
    throw error;
  }
}

const hashOf = (text: string) => createHash('sha1').update(text).digest('hex');

function rejectMultiline(pattern: string) {
  if (/[\n\r]|\\[nr]/.test(pattern)) throw new UserError('bulk is single-line only');
}

type Bounds = (id: string, text: string, within: string) => [number, number];

function lineRange(documentId: string, text: string, bounds: Bounds, within?: string) {
  if (!within) return [0, Infinity];
  const [start, end] = bounds(documentId, text, within);
  const count = (upTo: number) => text.slice(0, upTo).split('\n').length - 1;
  return [count(start), end >= text.length ? Infinity : count(end)];
}

export function scan(documentId: string, spec: BulkSpec, sectionBounds: Bounds): Hit[] {
  const text = tiptapClient.getContent(documentId, 'text') as string;
  const all = text.split('\n');
  const [first, last] = lineRange(documentId, text, sectionBounds, spec.within);
  const lines = all.slice(first, last);
  rejectMultiline(spec.pattern);
  const matcher = buildRegex(
    spec.regex ? spec.pattern : escapeRegex(spec.pattern),
    spec.caseSensitive
  );
  const raw = runBulkScan(lines, matcher, spec);
  if (raw.length / 4 > MAX_MATCHES) {
    throw new UserError(`too many matches (over ${MAX_MATCHES}); narrow the pattern or use within`);
  }
  const hits: Hit[] = [];
  for (let k = 0; k < raw.length; k += 4) {
    hits.push({
      line: first + (raw[k] as number) + 1,
      index: raw[k + 1] as number,
      length: raw[k + 2] as number,
      replacement: raw[k + 3] as string,
      lineText: lines[raw[k] as number]
    });
  }
  return hits;
}

const clip = (s: string) => s.replace(/\n/g, ' ');

function sampleOf(hit: Hit): string {
  const before = hit.lineText.slice(Math.max(0, hit.index - SAMPLE_RADIUS), hit.index);
  const after = hit.lineText.slice(hit.index + hit.length, hit.index + hit.length + SAMPLE_RADIUS);
  const old = hit.lineText.slice(hit.index, hit.index + hit.length);
  return `L${hit.line}: ${clip(before)}${old}${clip(after)} -> ${clip(before)}${clip(hit.replacement)}${clip(after)}`;
}

function remember(entry: Stored): string {
  const now = Date.now();
  for (const [token, e] of previews) if (now - e.createdAt > TOKEN_TTL_MS) previews.delete(token);
  while (previews.size >= MAX_TOKENS) previews.delete(previews.keys().next().value as string);
  const token = randomUUID().slice(0, 8);
  previews.set(token, entry);
  return token;
}

const lineCount = (hits: Hit[]) => new Set(hits.map((h) => h.line)).size;

export function bulkPreview(
  documentId: string,
  spec: BulkSpec,
  maxPreview: number,
  sectionBounds: Bounds
): string {
  const hits = scan(documentId, spec, sectionBounds);
  if (hits.length === 0) return '0 matches';
  const token = remember({
    documentId,
    spec,
    rev: tiptapClient.getRevision(documentId),
    hash: hashOf(tiptapClient.getContent(documentId, 'text') as string),
    createdAt: Date.now()
  });
  const samples = hits.slice(0, maxPreview).map(sampleOf).join('\n');
  return `${hits.length} matches in ${lineCount(hits)} lines (dry run)\n${samples}\ntoken: ${token}`;
}

export function bulkCommit(documentId: string, token: string, sectionBounds: Bounds): string {
  const entry = previews.get(token);
  if (!entry || entry.documentId !== documentId || Date.now() - entry.createdAt > TOKEN_TTL_MS) {
    previews.delete(token);
    throw new UserError('unknown or expired token; run edit.bulk with dryRun first');
  }
  const current = tiptapClient.getContent(documentId, 'text') as string;
  if (tiptapClient.getRevision(documentId) !== entry.rev || hashOf(current) !== entry.hash) {
    previews.delete(token);
    throw new UserError('document changed since preview; run dryRun again');
  }
  const hits = scan(documentId, entry.spec, sectionBounds);
  const edits = hits.map((h) => ({
    range: {
      from: { line: h.line, column: h.index + 1 },
      to: { line: h.line, column: h.index + h.length + 1 }
    },
    text: h.replacement
  }));
  tiptapClient.replaceRanges(documentId, edits);
  previews.delete(token);
  return `replaced ${hits.length} in ${lineCount(hits)} lines`;
}
