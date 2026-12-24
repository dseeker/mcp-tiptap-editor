import { afterEach, describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { toolRegistry, wrapHandler } from '../tools/index';
import { receipt, hunks } from '../tools/changes';
import { tiptapClient } from '../tiptap/client';

const ID = 'result-echo';
const DOC = '# Book\n\n## One\n\nalpha\n\n## Two\n\nbeta\ngamma\n\n## Three\n\ndelta\n';
const create = (text = DOC) => tiptapClient.createDocument(ID, text);
const text = () => tiptapClient.getContent(ID, 'text');

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const r = (await wrapHandler(toolRegistry[tool].handler)({ documentId: ID, ...args })) as {
    content: { text: string }[];
  };
  return r.content[0].text;
}

afterEach(() => tiptapClient.cleanup());

describe('mutating results show what changed', () => {
  test('replace_unique shows the new fragment of a long line', async () => {
    create(`${'x'.repeat(400)} old ${'y'.repeat(400)}`);
    const out = await call('edit', { operation: 'replace_unique', find: 'old', with: 'NEW' });
    expect(out).toContain('L1: ...');
    expect(out).toContain(' NEW ');
    expect(out.length).toBeLessThan(330);
  });

  test('at most three lines of a large change', async () => {
    create('a\nb');
    const lines = ['c1', 'c2', 'c3', 'c4', 'c5'];
    const out = await call('edit', { operation: 'insert_lines', line: 2, lines });
    expect(out.match(/^L\d+: /gm)).toEqual(['L2: ', 'L3: ', 'L6: ']);
  });

  test('a removal shows what went', async () => {
    create('a\nb\nc');
    const out = await call('edit', { operation: 'delete_lines', startLine: 2, endLine: 2 });
    expect(out).toContain('removed: "b"');
  });

  test('update_toc lists its entries', async () => {
    create();
    const out = await call('structure', { operation: 'update_toc', insertLine: 1 });
    expect(out).toContain('entries: Book; One; Two; Three');
  });

  test('the footer names the two places of a move, not everything between', async () => {
    create(`top\n${Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n')}`);
    const out = await call('edit', {
      operation: 'move_lines',
      startLine: 1,
      endLine: 1,
      targetLine: 32
    });
    expect(out).toContain('| lines 1-1, 31-31 |');
  });
});

describe('preservation receipt', () => {
  test.each([
    ['section', { operation: 'move', path: 'One', atEnd: true }, '3 lines moved'],
    ['section', { operation: 'duplicate', path: 'Two', newTitle: 'Copy' }, '4 lines copied'],
    ['section', { operation: 'split_by_heading', level: 2 }, 'source unchanged'],
    ['edit', { operation: 'move_lines', startLine: 9, endLine: 10, targetLine: 14 }, '2 lines'],
    ['clipboard', { operation: 'cut_text', find: 'alpha', after: 'delta' }, '1 lines moved'],
    ['clipboard', { operation: 'copy_text', find: 'alpha', after: 'delta' }, '1 lines copied'],
    ['clipboard', { operation: 'cut_text', startLine: 9, endLine: 10 }, '2 lines cut']
  ])('%s %j', async (tool, args, said) => {
    create();
    expect(await call(tool, args)).toContain(said);
  });

  test('none when rewritten links changed other lines', async () => {
    create('## P\n\n### B\n\n## Q\n\n### B\n\n## L\n\n[q](#b-1)\n');
    const out = await call('section', { operation: 'move', path: 'Q', before: 'P' });
    expect(out).toContain('1 links updated');
    expect(out).not.toContain('nothing else changed');
    expect(text()).toContain('[q](#b)');
  });

  test('is refused when anything else differs', () => {
    const before = ['a', 'b', 'c', 'd'];
    const sides = (after: string[]) => ({ before, after });
    expect(receipt('move', ['b'], sides(['a', 'c', 'b', 'd']))).toContain('1 lines moved');
    expect(receipt('move', ['b'], sides(['a', 'c', 'b', 'D']))).toBe('');
    expect(receipt('move', ['b'], sides(['a', 'c', 'd']))).toBe('');
    expect(receipt('copy', ['b'], sides(['a', 'b', 'c', 'b']))).toBe('');
    expect(receipt('cut', ['b'], sides(['a', 'c']))).toBe('');
  });

  test('a moved block is receipted wherever it goes', () => {
    const line = fc.constantFrom('a', 'b', '', 'c');
    fc.assert(
      fc.property(fc.array(line), fc.array(line), fc.nat(), (rest, extra, at) => {
        const block = ['x', ...extra, 'y'];
        const put = (i: number) => [...rest.slice(0, i), ...block, ...rest.slice(i)];
        const sides = { before: put(0), after: put(at % (rest.length + 1)) };
        expect(receipt('move', block, sides)).toContain('nothing else changed');
        expect(receipt('move', block, { ...sides, after: [...sides.after, 'z'] })).toBe('');
      })
    );
  });

  test('hunks cover every difference', () => {
    const lines = fc.array(fc.constantFrom('a', 'b', 'c'));
    fc.assert(
      fc.property(lines, lines, (before, after) => {
        const rebuilt: string[] = [];
        let old = 0;
        for (const h of hunks(before, after)) {
          rebuilt.push(...before.slice(old, h.oldFrom), ...after.slice(h.from, h.to));
          old = h.oldTo;
        }
        expect([...rebuilt, ...before.slice(old)]).toEqual(after);
      })
    );
  });
});
