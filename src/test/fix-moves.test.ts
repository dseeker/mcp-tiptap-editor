import { describe, test, expect, afterEach } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { sequenceTool } from '../tools/sequence';
import { documentTool } from '../tools/document';
import { editTool } from '../tools/edit';
import { sectionTool } from '../tools/section';
import { wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const id = 'fix-moves';
const text = () => tiptapClient.getContent(id, 'text') as string;
const html = () => tiptapClient.getContent(id, 'html') as string;
const make = (content: string, format: 'text' | 'html' = 'text') =>
  tiptapClient.createDocument(id, content, format);
const at = (line: number, column: number) => ({ line, column });
const range = (l1: number, c1: number, l2: number, c2: number) => ({
  from: at(l1, c1),
  to: at(l2, c2)
});
const call = async (
  tool: { handler: (a: never) => Promise<{ content: Array<{ text: string }> }> },
  args: Record<string, unknown>
) => (await tool.handler({ documentId: id, ...args } as never)).content[0].text;
const seq = (operations: unknown[], extra: Record<string, unknown> = {}) =>
  call(sequenceTool as never, { operations, ...extra });

const LISTED = '<p>a</p><ul><li><p>KEEP</p></li></ul><p>b</p>';

afterEach(() => tiptapClient.cleanup());

describe('apply_patch over non-line blocks', () => {
  test.each(['@@ -1,2 +1,1 @@\n a\n-b', '@@ -1,2 +1,2 @@\n-a\n-b\n+A\n+B'])(
    'refuses to delete the list in between: %p',
    async (patch) => {
      make(LISTED, 'html');
      const before = html();
      for (const dryRun of [true, false]) {
        await expect(
          call(documentTool as never, { operation: 'apply_patch', patch, dryRun })
        ).rejects.toThrow('non-line block');
      }
      expect(html()).toBe(before);
    }
  );

  test('delete_range and replace_range refuse too', async () => {
    make(LISTED, 'html');
    const before = html();
    for (const operation of ['delete_range', 'replace_range']) {
      await expect(
        call(editTool as never, {
          operation,
          range: range(1, 1, 2, 1),
          ...(operation === 'replace_range' && { text: 'x' })
        })
      ).rejects.toThrow('non-line block');
    }
    expect(html()).toBe(before);
  });
});

describe('mapped mode', () => {
  test('targets the right line after a list', async () => {
    make('<ul><li><p>K</p></li></ul><p>aaa</p><p>bbb</p><p>ccc</p>', 'html');
    await seq(
      [
        { tool: 'edit', operation: 'insert_text', params: { position: at(1, 1), text: '!' } },
        {
          tool: 'edit',
          operation: 'replace_range',
          params: { range: range(2, 1, 2, 4), text: 'ZZ' }
        }
      ],
      { mode: 'mapped' }
    );
    expect(text()).toBe('!aaa\nZZ\nccc');
  });

  test.each(['replace_range', 'delete_range'])(
    '%s rejects an inverted range',
    async (operation) => {
      make('hello world\nsecond');
      const params = {
        range: range(2, 3, 1, 2),
        ...(operation === 'replace_range' && { text: 'ZZ' })
      };
      await expect(
        seq([{ tool: 'edit', operation, params }], {
          mode: 'mapped'
        })
      ).rejects.toThrow('end is before start');
      expect(text()).toBe('hello world\nsecond');
    }
  );
});

test('rollback of load_from_file restores the file encoding', async () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-fix-moves-'));
  try {
    const crlf = join(dir, 'crlf.md');
    const lf = join(dir, 'lf.md');
    writeFileSync(crlf, '\uFEFFa\r\nb\r\n');
    writeFileSync(lf, 'q\n');
    await call(documentTool as never, { operation: 'load_from_file', filePath: crlf });
    await expect(
      seq(
        [
          { tool: 'document', operation: 'load_from_file', params: { filePath: lf } },
          { tool: 'nope', operation: 'x' }
        ],
        { atomic: true }
      )
    ).rejects.toThrow('rolled back');
    await call(documentTool as never, {
      operation: 'save_to_file',
      filePath: crlf,
      overwrite: true
    });
    expect(readFileSync(crlf, 'utf8')).toBe('\uFEFFa\r\nb\r\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('document.changes over identical text says no changes', async () => {
  make('a');
  const run = wrapHandler(sequenceTool.handler as never);
  const changes = wrapHandler(documentTool.handler as never);
  const insert = {
    tool: 'edit',
    operation: 'insert_text',
    params: { position: at(1, 1), text: 'x' }
  };
  await run({ documentId: id, operations: [insert] } as never);
  const since = tiptapClient.getRevision(id);
  const failing = [insert, { tool: 'nope', operation: 'x' }];
  await run({ documentId: id, operations: failing, atomic: true } as never).catch(() => {});
  const result = await changes({ documentId: id, operation: 'changes', sinceRev: since } as never);
  const out = (result as { content: Array<{ text: string }> }).content[0].text;
  expect(out).toContain('no changes');
  expect(out).not.toContain('checkpoint');
});

describe('section.move before a setext heading', () => {
  test.each([
    ['# T\nBeta\n-\nGamma\n---', { after: 'Gamma' }],
    ['# T\nBeta\n-\nGamma\n---\nZ\n---', { before: 'Z' }],
    ['---\n---\nBeta\n-\nGamma\n---', { after: 'Gamma' }]
  ])('keeps the underline with its text: %p', async (doc, where) => {
    make(doc);
    await call(sectionTool as never, { operation: 'move', path: 'Beta', ...where });
    expect(text()).toContain('Gamma\n---\n\nBeta\n-');
  });
});

describe('footer range', () => {
  const span = (edit: () => void) => {
    tiptapClient.beginChangeTracking(id);
    edit();
    return tiptapClient.endChangeTracking(id);
  };

  test('covers both lines of a split', () => {
    make('abc\ndef');
    expect(span(() => tiptapClient.replaceRange(id, range(1, 1, 1, 4), '\n'))).toEqual({
      fromLine: 1,
      toLine: 2
    });
  });

  test('covers both lines of a move that empties a line', () => {
    make('\n***');
    expect(span(() => tiptapClient.moveLines(id, 1, 1, 3))).toEqual({ fromLine: 1, toLine: 2 });
  });

  test('covers all new lines of a replaced body', async () => {
    make('# G\n    # nope\nbeta\n===');
    tiptapClient.beginChangeTracking(id);
    await call(sectionTool as never, { operation: 'replace_body', path: 'G', text: '- item' });
    expect(tiptapClient.endChangeTracking(id)?.toLine).toBe(3);
  });
});

describe('moves that would hide or merge headings are refused', () => {
  const refused = async (doc: string, move: () => unknown) => {
    make(doc);
    await expect(Promise.resolve().then(move)).rejects.toThrow('heading');
    expect(text()).toBe(doc);
    expect(tiptapClient.getRevision(id)).toBe(0);
  };

  test.each([
    ['Alpha\n-\nBeta\n---', 'Beta', 2],
    ['# A\n```\ncode\n```\n# B\nbody', 'B', 3],
    ['---\nt: x\n---\n# B', 'B', 2],
    ['# B\nbody\n# A\n```\ncode', 'A', 1]
  ])('move_block in %p', async (doc, heading, line) => {
    await refused(doc, () => tiptapClient.moveBlock(id, heading, line));
  });

  test.each([
    { operation: 'move', path: 'A', before: 'B' },
    { operation: 'swap', path: 'A', with: 'B' }
  ])('section.$operation with an unclosed fence', async (args) => {
    await refused('# B\nbody\n# A\n```\ncode', () => call(sectionTool as never, args));
  });
});

describe('result echo and anchor errors', () => {
  test('replace_range shows the resulting line, so a short end column is visible', async () => {
    make('the cat sat');
    const out = await call(editTool as never, {
      operation: 'replace_range',
      range: range(1, 5, 1, 7),
      text: 'dog'
    });
    expect(out).toContain('L1: the dogt sat');
  });

  test('echo is at most 3 lines and truncates long ones', async () => {
    make('x'.repeat(500));
    const out = await call(editTool as never, {
      operation: 'insert_text',
      position: at(1, 250),
      text: 'a\nb\nc\nd\ne'
    });
    const echoed = out.split('\n').slice(1);
    expect(echoed).toHaveLength(3);
    expect(Math.max(...echoed.map((l) => l.length))).toBeLessThan(100);
  });

  test('N matches error names the whole-line match', async () => {
    make('a cat\ncat\nconcat');
    await expect(
      call(editTool as never, { operation: 'replace_unique', find: 'cat', with: 'dog' })
    ).rejects.toThrow('occurrence 2 is a whole line');
  });
});
