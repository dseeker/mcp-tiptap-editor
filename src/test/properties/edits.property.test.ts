import { afterEach, describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { document, makeCall, MUTATIONS, opSpec, type Doc, type OpSpec } from './arbitraries.js';
import { tiptapClient } from '../../tiptap/client.js';
import { decodeFileText, encodeFileText } from '../../tools/document.js';
import { attempt, call, closeAll, runs, workspace } from './harness.js';

const FOOTER = /\[rev \d+ \| lines (\d+-\d+(?:, \d+-\d+)*) \| Δlines ([+-]\d+) \|/;
let ws: ReturnType<typeof workspace>;
afterEach(() => ws?.remove());

/**
 * Lines outside the range the footer reports are byte-identical. One exception: an unterminated
 * last line that gets a line break may gain the '\r' of a CRLF.
 */
function assertOutsideUnchanged(before: string, after: string, out: string): void {
  const footer = FOOTER.exec(out);
  expect(footer, `no footer range: ${out}`).not.toBeNull();
  const spans = footer![1].split(', ').map((span) => span.split('-').map(Number));
  const [from, to] = [spans[0][0], spans[spans.length - 1][1]];
  const delta = Number(footer![2]);
  const a = before.replace(/^\uFEFF/, '').split('\n');
  const b = after.replace(/^\uFEFF/, '').split('\n');
  const old = (j: number, now: string) => (j === a.length - 1 && now === `${a[j]}\r` ? now : a[j]);
  const above = b.slice(0, from - 1);
  expect(above, 'lines above the reported range').toEqual(above.map((l, i) => old(i, l)));
  expect(above.length).toBe(from - 1);
  const below = b.slice(to);
  expect(below.length, 'line count below the reported range').toBe(a.length - (to - delta));
  expect(below, 'lines below the reported range').toEqual(
    below.map((l, i) => old(to - delta + i, l))
  );
  // between two reported ranges the lines are old ones, unaltered and in their old order
  let at = from - 1;
  spans.slice(1).forEach(([next], k) => {
    const gap = b.slice(spans[k][1], next - 1);
    while (at + gap.length <= a.length && !gap.every((l, i) => old(at + i, l) === l)) at++;
    expect(at + gap.length, 'lines between the reported ranges').toBeLessThanOrEqual(a.length);
    at += gap.length;
  });
}

function assertEncodingKept(before: string, after: string, args: Record<string, unknown>): void {
  if (after === '') return;
  // a BOM is part of the file, not of line 1
  expect(after.startsWith('\uFEFF')).toBe(before.startsWith('\uFEFF'));
  const hasCR = /\r/.test(before) || JSON.stringify(args).includes('\\r');
  if (!hasCR) expect(after).not.toContain('\r');
  const pureCRLF = before.includes('\r\n') && !/(?<!\r)\n/.test(before);
  if (pureCRLF) expect(after).not.toMatch(/(?<!\r)\n/);
}

async function checkEdit(doc: Doc, spec: OpSpec, index: number): Promise<void> {
  closeAll();
  ws.write('a.md', doc.raw);
  const documentId = ws.id('a.md');
  const text = await call('document', { operation: 'get_content', documentId });
  const { tool, args } = makeCall(spec, text.replace(/\n\[opened [^\n]*$/, ''), index);
  const result = await attempt(tool, { ...args, documentId });
  const after = ws.read('a.md');
  // every call leaves the file equal to the document in memory
  const memory = tiptapClient.getContent(documentId, 'text');
  expect(encodeFileText(memory, decodeFileText(doc.raw).encoding)).toBe(after);
  if (!result.ok) {
    expect(after, `failed call changed the file: ${result.out}`).toBe(doc.raw);
    return;
  }
  if (after === doc.raw) return;
  assertEncodingKept(doc.raw, after, args);
  assertOutsideUnchanged(doc.raw, after, result.out);
  await call('history', { operation: 'undo', documentId });
  expect(ws.read('a.md'), 'undo restores the exact bytes').toBe(doc.raw);
  await call('history', { operation: 'redo', documentId });
  expect(ws.read('a.md'), 'redo restores the edit').toBe(after);
}

async function checkChain(doc: Doc, specs: OpSpec[]): Promise<void> {
  closeAll();
  ws.write('a.md', doc.raw);
  const documentId = ws.id('a.md');
  let edits = 0;
  for (const spec of specs) {
    const before = ws.read('a.md');
    await call('document', { operation: 'get_info', documentId });
    const text = tiptapClient.getContent(documentId, 'text');
    const { tool, args } = makeCall(spec, text);
    await attempt(tool, { ...args, documentId });
    if (ws.read('a.md') !== before) edits++;
  }
  const last = ws.read('a.md');
  for (let i = 0; i < edits; i++) await call('history', { operation: 'undo', documentId });
  expect(ws.read('a.md'), 'one undo per editing call').toBe(doc.raw);
  for (let i = 0; i < edits; i++) await call('history', { operation: 'redo', documentId });
  expect(ws.read('a.md')).toBe(last);
}

describe('property: every mutating operation', () => {
  test('chains of edits undo one call at a time back to the exact bytes', async () => {
    ws = workspace();
    const chain = fc.array(opSpec, { minLength: 2, maxLength: 6 });
    await fc.assert(fc.asyncProperty(document, chain, checkChain), runs(250));
  }, 90_000);

  test('changes only the reported lines, keeps the encoding, and undoes to the exact bytes', async () => {
    ws = workspace();
    for (let index = 0; index < MUTATIONS.length; index++) {
      await fc.assert(
        fc.asyncProperty(document, opSpec, (doc, spec) => checkEdit(doc, spec, index)),
        runs(30)
      );
    }
  }, 90_000);
});
