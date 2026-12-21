/**
 * Tests for document.apply_patch (unified diff by context + legacy operations)
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const D = 'patch-doc';
const patch = async (p: unknown, extra: Record<string, unknown> = {}) =>
  (
    (await documentTool.handler({
      operation: 'apply_patch',
      documentId: D,
      patch: p,
      ...extra
    } as never)) as { content: { text: string }[] }
  ).content[0].text;
const text = () => (tiptapClient.getContent(D, 'text') as string).replace(/\n+$/, '');
const make = (s: string) => tiptapClient.createDocument(D, s);

describe('document.apply_patch unified diff', () => {
  afterEach(() => tiptapClient.cleanup());

  test('single hunk', async () => {
    make('a\nb\nc\nd');
    const out = await patch('--- x\n+++ x\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n');
    expect(out).toContain('applied 1 hunks (+1 -1 lines)');
    expect(text()).toBe('a\nB\nc\nd');
  });

  test('multi hunk', async () => {
    make('a\nb\nc\nd\ne\nf');
    const out = await patch('@@ -1,2 +1,2 @@\n a\n-b\n+X\n@@ -5,2 +5,3 @@\n e\n f\n+g\n');
    expect(out).toContain('applied 2 hunks (+2 -1 lines)');
    expect(text()).toBe('a\nX\nc\nd\ne\nf\ng');
  });

  test('wrong line numbers still apply', async () => {
    make('a\nb\nc\nd');
    await patch('@@ -40,2 +40,2 @@\n c\n-d\n+D\n');
    expect(text()).toBe('a\nb\nc\nD');
  });

  test('ambiguous context errors and leaves doc unchanged', async () => {
    make('x\nsame\ny\nsame\nz');
    await expect(patch('@@ -3,1 +3,1 @@\n-same\n+other\n')).rejects.toThrow(/hunk 1.*ambiguous/);
    expect(text()).toBe('x\nsame\ny\nsame\nz');
  });

  test('nearest to hint wins', async () => {
    make('x\nsame\ny\nsame\nz');
    await patch('@@ -4,1 +4,1 @@\n-same\n+other\n');
    expect(text()).toBe('x\nsame\ny\nother\nz');
  });

  test('missing context leaves doc unchanged (atomic)', async () => {
    make('a\nb\nc');
    await expect(patch('@@ -1,1 +1,1 @@\n-a\n+A\n@@ -2,1 +2,1 @@\n-nope\n+N\n')).rejects.toThrow(
      /hunk 2.*not found/
    );
    expect(text()).toBe('a\nb\nc');
  });

  test('trailing whitespace tolerance', async () => {
    make('a\nb\nc');
    tiptapClient.insertText(D, { line: 1, column: 2 }, '  ');
    await patch('@@ -1,2 +1,2 @@\n a\n-b\n+B\n');
    expect(text()).toBe('a  \nB\nc'); // document's own trailing whitespace is kept
  });

  test('pure insertion and deletion', async () => {
    make('a\nb\nc');
    await patch('@@ -1,0 +2,1 @@\n+ins\n');
    expect(text()).toBe('a\nins\nb\nc');
    await patch('@@ -3,1 +3,0 @@\n-b\n');
    expect(text()).toBe('a\nins\nc');
  });

  test('dryRun validates without applying', async () => {
    make('a\nb');
    const out = await patch('@@ -1,1 +1,1 @@\n-a\n+A\n', { dryRun: true });
    expect(out).toContain('dry run ok');
    expect(text()).toBe('a\nb');
    await expect(patch('@@ -1,1 +1,1 @@\n-zzz\n+A\n', { dryRun: true })).rejects.toThrow();
  });

  test('one undo reverts all hunks', async () => {
    make('a\nb\nc\nd\ne');
    await patch('@@ -1,1 +1,1 @@\n-a\n+A\n@@ -5,1 +5,1 @@\n-e\n+E\n');
    expect(text()).toBe('A\nb\nc\nd\nE');
    tiptapClient.undo(D);
    expect(text()).toBe('a\nb\nc\nd\ne');
  });

  test('legacy operations format still works', async () => {
    make('a\nb\nc');
    await patch({ operations: [{ type: 'replace', line: 2, content: 'B' }] });
    expect(text()).toBe('a\nB\nc');
  });

  test('multi-file diff headers between hunks are ignored', async () => {
    make('a\nb\nc\nd');
    const diff =
      'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n-a\n+A\n' +
      'diff --git a/y b/y\nindex 3..4 100644\n--- a/y\n+++ b/y\n@@ -4,1 +4,1 @@\n-d\n+D\n';
    await patch(diff);
    expect(text()).toBe('A\nb\nc\nD');
  });

  test('pure insertion past the end keeps the final newline', async () => {
    make('a\nb\n');
    await patch('@@ -99,0 +99,1 @@\n+z\n');
    expect(tiptapClient.getContent(D, 'text')).toBe('a\nb\nz\n');
  });

  test('insertion with context is placed by context, not hint', async () => {
    make('a\nb\nc');
    await patch('@@ -90,2 +90,3 @@\n b\n+ins\n c\n');
    expect(text()).toBe('a\nb\nins\nc');
  });

  test('adjacent deletion and replacement hunks do not overlap', async () => {
    make('a\nb\nc\nd');
    await patch('@@ -2,1 +2,0 @@\n-b\n@@ -3,1 +3,1 @@\n-c\n+C\n');
    expect(text()).toBe('a\nC\nd');
  });

  test('dryRun with legacy operations is rejected', async () => {
    make('a\nb');
    await expect(
      patch({ operations: [{ type: 'replace', line: 1, content: 'A' }] }, { dryRun: true })
    ).rejects.toThrow(/dryRun is only supported for unified diffs/);
    expect(text()).toBe('a\nb');
  });
});
