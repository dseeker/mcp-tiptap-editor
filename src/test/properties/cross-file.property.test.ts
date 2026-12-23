/** Calls that write two files: all or nothing, the source of a copy untouched, undo restores. */
import { existsSync } from 'fs';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { parseHeadings } from '../../tiptap/client.js';
import { document, opSpec, type Doc, type OpSpec } from './arbitraries.js';
import { attempt, call, closeAll, runs, workspace } from './harness.js';

let ws: ReturnType<typeof workspace>;
beforeEach(() => (ws = workspace()));
afterEach(() => {
  delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
  ws.remove();
});

type Step = { tool: string; operation: string; params: Record<string, unknown> };
type Kind = 'move_lines' | 'copy_lines' | 'move' | 'duplicate';
const KINDS: Kind[] = ['move_lines', 'copy_lines', 'move', 'duplicate'];

const lineCount = (text: string) => text.split('\n').length;
const pick = (n: number, f: number) => 1 + Math.floor(f * n);
const headingsOf = (text: string) => parseHeadings(text.split('\n')).map((h) => h.text);

function crossStep(kind: Kind, spec: OpSpec, source: string, target: string | null): Step {
  const toDocumentId = ws.id('b.md');
  if (kind === 'move_lines' || kind === 'copy_lines') {
    const [startLine, endLine] = [
      pick(lineCount(source), spec.a),
      pick(lineCount(source), spec.b)
    ].sort((x, y) => x - y);
    const targetLine = pick(target === null ? 1 : lineCount(target), spec.c);
    const copy = kind === 'copy_lines';
    return {
      tool: 'edit',
      operation: 'move_lines',
      params: { startLine, endLine, targetLine, toDocumentId, copy }
    };
  }
  const titles = headingsOf(source);
  const path = titles[pick(titles.length, spec.a) - 1] ?? 'Intro';
  const there = headingsOf(target ?? '');
  const where =
    spec.flag && there.length ? { before: there[pick(there.length, spec.b) - 1] } : { atEnd: true };
  return { tool: 'section', operation: kind, params: { path, toDocumentId, ...where } };
}

const target = fc.option(document, { nil: null, freq: 4 });
const kind = fc.constantFrom(...KINDS);

function setUp(source: Doc, other: Doc | null): void {
  closeAll();
  ws.remove();
  ws = workspace();
  ws.write('a.md', source.raw);
  if (other) ws.write('b.md', other.raw);
}
const state = () => [ws.read('a.md'), existsSync(ws.id('b.md')) ? ws.read('b.md') : null];
const run = (step: Step) =>
  attempt(step.tool, { ...step.params, operation: step.operation, documentId: ws.id('a.md') });
const sequence = (operations: unknown[], mode?: string) =>
  attempt('execute_sequence', { documentId: ws.id('a.md'), operations, mode });
const failing = {
  tool: 'edit',
  operation: 'delete_lines',
  params: { startLine: 9e6, endLine: 9e6 }
};

/** A BOM is part of the file, a CR part of the line break */
const content = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');

async function checkSuccess(source: Doc, other: Doc | null, k: Kind, spec: OpSpec) {
  setUp(source, other);
  const before = state();
  const result = await run(crossStep(k, spec, source.raw, other?.raw ?? null));
  const after = state();
  if (!result.ok) return void expect(after, result.out).toEqual(before);
  const copies = k === 'copy_lines' || k === 'duplicate';
  if (copies) expect(after[0], 'the source of a copy').toBe(before[0]);
  else if (after[1] !== before[1]) {
    // a move loses no line and invents none (anchor links may be rewritten)
    const all = (files: (string | null)[]) =>
      files
        .flatMap((f) => content(f ?? ''))
        .map((l) => l.replace(/\(#[^)]*\)/g, '()'))
        .sort();
    expect(all(after)).toEqual(all(before));
  }
  for (const [i, name] of ['a.md', 'b.md'].entries()) {
    if (after[i] === before[i]) continue;
    await call('history', { operation: 'undo', documentId: ws.id(name) });
    // undoing the creation of a file leaves it empty
    expect(ws.read(name), `undo restores ${name}`).toBe(before[i] ?? '');
  }
}

describe('property: calls across two files', () => {
  test('write both or neither, keep the source of a copy and undo to the exact bytes', async () => {
    await fc.assert(fc.asyncProperty(document, target, kind, opSpec, checkSuccess), runs(200));
  }, 60_000);

  test('a later failing step leaves both files as they were', async () => {
    await fc.assert(
      fc.asyncProperty(
        document,
        target,
        kind,
        opSpec,
        fc.constantFrom(undefined, 'mapped'),
        async (source, other, k, spec, mode) => {
          setUp(source, other);
          const before = state();
          const step = crossStep(k, spec, source.raw, other?.raw ?? null);
          const result = await sequence([step, failing], mode);
          expect(result.ok).toBe(false);
          expect(state(), result.out).toEqual(before);
        }
      ),
      runs(100)
    );
  }, 60_000);

  test('a target over the size limit leaves both files as they were', async () => {
    await fc.assert(
      fc.asyncProperty(document, document, kind, opSpec, async (source, other, k, spec) => {
        setUp(source, other);
        const before = state();
        const limit = Math.max(...[source, other].map((d) => Buffer.byteLength(d.raw)));
        process.env.TIPTAP_MAX_DOCUMENT_BYTES = String(limit + 1);
        const result = await run(crossStep(k, spec, source.raw, other.raw));
        delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
        if (!result.ok) expect(state(), result.out).toEqual(before);
      }),
      runs(100)
    );
  }, 60_000);
});
