import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Transform } from '@tiptap/pm/transform';
import { tiptapClient } from '../tiptap/client.js';
import { documentTool } from '../tools/document.js';
import { formatTool } from '../tools/format.js';
import { sectionTool } from '../tools/section.js';

const run = (operation: string, args: object) =>
  sectionTool.handler({ documentId: 'mem', operation, ...args } as never);

/** 200 sections, 2000+ lines */
const DOC = Array.from({ length: 200 }, (_, s) =>
  [`## S${s}`, '', ...Array.from({ length: 8 }, (_, i) => `line ${s}.${i}`), ''].join('\n')
).join('\n');

afterEach(() => tiptapClient.cleanup());

describe('undo memory', () => {
  test('a section move keeps the nodes of the lines that stay or only move', async () => {
    tiptapClient.createDocument('mem', DOC);
    const nodes = () => {
      const all = new Set<unknown>();
      tiptapClient.getSnapshot('mem').forEach((node) => all.add(node));
      return all;
    };
    const before = nodes();
    await run('move', { path: 'S3', atEnd: true });
    const created = [...nodes()].filter((node) => !before.has(node));
    // at most the blank separators are new
    expect(created.length).toBeLessThanOrEqual(2);
    expect(tiptapClient.undo('mem')).toBe(true);
    expect(tiptapClient.getContent('mem', 'text')).toBe(DOC);
  });

  test('a move in a document too large for the line diff table stays one undo step', async () => {
    const big = Array.from({ length: 6 }, (_, n) => DOC.replaceAll('## S', `## P${n}-`)).join('\n');
    tiptapClient.createDocument('mem', big);
    await run('move', { path: 'P0-3', atEnd: true });
    const moved = tiptapClient.getContent('mem', 'text');
    expect(moved.indexOf('## P0-3\n')).toBeGreaterThan(moved.indexOf('## P5-199\n'));
    expect(tiptapClient.undo('mem')).toBe(true);
    expect(tiptapClient.getContent('mem', 'text')).toBe(big);
    expect(tiptapClient.redo('mem')).toBe(true);
    expect(tiptapClient.getContent('mem', 'text')).toBe(moved);
  });

  test('many changed runs are written as one step, not one rebuild per run', async () => {
    tiptapClient.createDocument('mem', DOC);
    const step = spyOn(Transform.prototype, 'step');
    await formatTool.handler({
      documentId: 'mem',
      operation: 'convert_levels',
      fromLevel: 2,
      toLevel: 3
    } as never);
    expect(step.mock.calls.length).toBe(1);
    step.mockRestore();
    expect(tiptapClient.undo('mem')).toBe(true);
    expect(tiptapClient.getContent('mem', 'text')).toBe(DOC);
  });

  test('a missing snapshot of a large document names the size limit', async () => {
    tiptapClient.createDocument('mem', 'x'.repeat(1024 * 1024 + 1));
    tiptapClient.insertText('mem', { line: 1, column: 1 }, 'y');
    await expect(
      documentTool.handler({ documentId: 'mem', operation: 'changes', sinceRev: 0 } as never)
    ).rejects.toThrow(/over 1 MiB keep no snapshots/);
  });
});
