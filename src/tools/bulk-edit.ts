/** Bulk find/replace with dry-run preview and token-bound commit. */
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { UserError } from 'fastmcp';
import type { Confirmation } from '../elicitation.js';
import { tiptapClient } from '../tiptap/client.js';
import { buildRegex, escapeRegex } from './search.js';
import { nearQuote } from './anchor.js';

const MAX_MATCHES = 10_000;
const MAX_TOKENS = 20;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const SAMPLE_RADIUS = 30;
// Ask the user from 50 changed matches, or from 10 when they reach 25% of the line count.
const CONFIRM_ALWAYS_MATCHES = 50;
const CONFIRM_DENSE_MATCHES = 10;
const CONFIRM_DENSE_SHARE = 0.25;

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
      if (m[0].length === 0) {
        skippedEmpty = true;
        // by code point: with the u flag, an index inside a surrogate pair snaps back
        re.lastIndex += lines[i].codePointAt(re.lastIndex) > 0xffff ? 2 : 1;
        continue;
      }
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
    skippedEmpty: false,
    limit: MAX_MATCHES + 1,
    template: spec.replacement,
    isRegex: spec.regex
  };
  try {
    const out = Array.from(
      vm.runInNewContext(SCAN_SCRIPT, sandbox, { timeout: REGEX_TIMEOUT_MS }) as Array<
        string | number
      >
    );
    if (out.length === 0 && sandbox.skippedEmpty) {
      throw new UserError(
        'zero-length matches are not supported; capture the line instead, e.g. ^(.+)$ with > $1'
      );
    }
    return out;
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

/** Astral characters need the u flag (else '.' splits them); patterns it rejects keep working. */
function unicodeAware(matcher: RegExp, lines: string[]): RegExp {
  if (!lines.some((l) => /[\uD800-\uDFFF]/.test(l))) return matcher;
  try {
    return new RegExp(matcher.source, `${matcher.flags}u`);
  } catch {
    return matcher;
  }
}

type Bounds = (id: string, text: string, within: string) => [number, number];

function lineRange(documentId: string, text: string, bounds: Bounds, within?: string) {
  if (!within) return [0, Infinity];
  const [start, end] = bounds(documentId, text, within);
  const count = (upTo: number) => text.slice(0, upTo).split('\n').length - 1;
  if (start >= text.length) return [0, 0]; // empty last section: not the heading line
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
  const raw = runBulkScan(lines, unicodeAware(matcher, lines), spec);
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

const DEFAULT_SAMPLES = 3;

/**
 * The preview rows. In a longer preview than the default, matches whose text and context read the
 * same share a row that says how often and where; a different context keeps its own row, so that a
 * match inside another word is seen.
 */
function samplesOf(hits: Hit[], max: number): string {
  const groups = new Map<string, Hit[]>();
  for (const hit of hits) {
    const key = sampleOf(hit).slice(`L${hit.line}: `.length);
    const group = groups.get(key);
    if (group) group.push(hit);
    else groups.set(key, [hit]);
  }
  if (max <= DEFAULT_SAMPLES || groups.size === hits.length) {
    return hits.slice(0, max).map(sampleOf).join('\n');
  }
  const rows = [...groups.values()].slice(0, max).map((group) => {
    if (group.length === 1) return sampleOf(group[0]);
    const lines = [...new Set(group.map((h) => h.line))];
    const shown = Math.max(max, 20);
    const where = lines.slice(0, shown).join(',') + (lines.length > shown ? ',...' : '');
    return `${sampleOf(group[0])} (x${group.length}: L${where})`;
  });
  return rows.join('\n');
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

function quoteMiss(documentId: string, spec: BulkSpec, sectionBounds: Bounds): string {
  if (spec.regex) return '';
  const text = tiptapClient.getContent(documentId, 'text');
  const [from, to] = spec.within ? sectionBounds(documentId, text, spec.within) : [0, text.length];
  return nearQuote(text, spec.pattern, from, to, true);
}

export function bulkPreview(
  documentId: string,
  spec: BulkSpec,
  maxPreview: number,
  sectionBounds: Bounds
): string {
  const hits = scan(documentId, spec, sectionBounds);
  if (hits.length === 0) return `0 matches${quoteMiss(documentId, spec, sectionBounds)}`;
  const token = remember({
    documentId,
    spec,
    rev: tiptapClient.getRevision(documentId),
    hash: hashOf(tiptapClient.getContent(documentId, 'text') as string),
    createdAt: Date.now()
  });
  const samples = samplesOf(hits, maxPreview);
  return `${hits.length} matches in ${lineCount(hits)} lines (dry run)\n${samples}\ntoken: ${token}`;
}

/** The params that apply a preview's replacement without a token */
function again({ pattern, replacement, regex, caseSensitive, within }: BulkSpec): string {
  return JSON.stringify({
    pattern,
    replacement,
    ...(regex && { regex }),
    ...(!caseSensitive && { caseSensitive }),
    ...(within && { within }),
    dryRun: false
  });
}

function findPreview(documentId: string, token: string): Stored | null {
  const entry = previews.get(token);
  if (!entry || entry.documentId !== documentId) return null;
  return Date.now() - entry.createdAt > TOKEN_TTL_MS ? null : entry;
}

function isStale(entry: Stored): boolean {
  const text = tiptapClient.getContent(entry.documentId, 'text') as string;
  return tiptapClient.getRevision(entry.documentId) !== entry.rev || hashOf(text) !== entry.hash;
}

const isChange = (h: Hit) => h.lineText.slice(h.index, h.index + h.length) !== h.replacement;

/** Question to ask before applying `spec`; null if it changes too little to bother the user. */
export function bulkQuestion(
  documentId: string,
  spec: BulkSpec,
  sectionBounds: Bounds
): string | null {
  const changes = scan(documentId, spec, sectionBounds).filter(isChange).length;
  const share = changes / tiptapClient.getLineCount(documentId);
  const isLarge =
    changes >= CONFIRM_ALWAYS_MATCHES ||
    (changes >= CONFIRM_DENSE_MATCHES && share >= CONFIRM_DENSE_SHARE);
  return isLarge ? `Replace ${changes} matches in ${documentId}?` : null;
}

/** Confirmation for a commit; null if it is small or would be refused anyway. */
export function commitConfirmation(
  documentId: string,
  token: string,
  sectionBounds: Bounds
): Confirmation | null {
  const entry = findPreview(documentId, token);
  if (!entry || !tiptapClient.listDocuments().includes(documentId) || isStale(entry)) return null;
  const question = bulkQuestion(documentId, entry.spec, sectionBounds);
  return question ? { question, onRefused: () => previews.delete(token) } : null;
}

export function bulkCommit(documentId: string, token: string, sectionBounds: Bounds): string {
  const entry = findPreview(documentId, token);
  if (!entry) {
    previews.delete(token);
    throw new UserError('unknown or expired token; run edit.bulk with dryRun first');
  }
  if (isStale(entry)) {
    previews.delete(token);
    throw new UserError(
      `document changed since preview; nothing applied. Redo in one call, on every match as the text is now: edit bulk ${again(entry.spec)}`
    );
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
