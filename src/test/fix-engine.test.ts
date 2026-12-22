import { describe, test, expect, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const DOC = 'fix-engine';

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const wrapped = wrapHandler(toolRegistry[tool].handler);
  const r = (await wrapped({ documentId: DOC, ...args })) as { content: { text: string }[] };
  return r.content[0].text;
}
const edit = (args: Record<string, unknown>) => call('edit', args);
const create = (text: string) => tiptapClient.createDocument(DOC, text);
const text = () => tiptapClient.getContent(DOC, 'text') as string;
const rev = () => tiptapClient.getRevision(DOC);
const range = (l1: number, c1: number, l2: number, c2: number) => ({
  from: { line: l1, column: c1 },
  to: { line: l2, column: c2 }
});

afterEach(() => {
  if (tiptapClient.listDocuments().includes(DOC)) tiptapClient.deleteDocument(DOC);
});

describe('edit.bulk', () => {
  test.each([
    ['see Empty\n# Empty', 'Empty', 'Empty'],
    ['Title\n\nEmpty\n-----', '-----', 'Empty']
  ])('empty last section never matches its heading (%j)', async (doc, pattern, within) => {
    create(doc);
    expect(await edit({ operation: 'bulk', pattern, replacement: 'Z', within })).toBe('0 matches');
  });

  test("dryRun:false works when a sample contains 'token: '", async () => {
    create('API token: abc\nfoo');
    await edit({ operation: 'bulk', pattern: 'abc', replacement: 'xyz', dryRun: false });
    expect(text()).toBe('API token: xyz\nfoo');
  });

  test.each(['^', '$'])('zero-width regex %s is refused, not reported as 0', async (pattern) => {
    create('a\nb');
    await expect(
      edit({ operation: 'bulk', pattern, replacement: '> ', regex: true })
    ).rejects.toThrow('zero-length');
  });

  test('zero-width hits are still skipped next to real ones', async () => {
    create('baa');
    await edit({ operation: 'bulk', pattern: 'a*', replacement: 'X', regex: true, dryRun: false });
    expect(text()).toBe('bX');
  });

  test('regex dot takes a whole emoji', async () => {
    create('a😀b');
    await edit({ operation: 'bulk', pattern: 'a.', replacement: 'z', regex: true, dryRun: false });
    expect(text()).toBe('zb');
  });

  test('patterns invalid with the u flag keep working', async () => {
    create('a-b');
    await edit({ operation: 'bulk', pattern: '\\-', replacement: '+', regex: true, dryRun: false });
    expect(text()).toBe('a+b');
  });
});

describe('no-op edits', () => {
  test.each([
    ['replace_unique', { operation: 'replace_unique', find: 'l3', with: 'l3' }],
    ['replace_range', { operation: 'replace_range', range: range(2, 1, 2, 3), text: 'l2' }],
    ['replace_all', { operation: 'replace_all', searchText: 'l1', replaceText: 'l1' }],
    ['move_lines', { operation: 'move_lines', startLine: 2, endLine: 2, targetLine: 2 }]
  ])('%s leaves rev, footer and undo history alone', async (_name, args) => {
    create('l1\nl2\nl3');
    await edit({ operation: 'insert_text', position: { line: 1, column: 1 }, text: 'x ' });
    await call('history', { operation: 'undo' });
    const at = rev();
    expect(await edit(args)).not.toContain('[rev');
    expect(rev()).toBe(at);
    await call('history', { operation: 'redo' });
    expect(text()).toBe('x l1\nl2\nl3');
  });

  test('a call with a net-zero result leaves rev and history alone', () => {
    create('a');
    tiptapClient.beginChangeTracking(DOC);
    tiptapClient.insertText(DOC, { line: 1, column: 2 }, 'b');
    tiptapClient.deleteRange(DOC, range(1, 2, 1, 3));
    expect(tiptapClient.endChangeTracking(DOC)).toBeNull();
    expect(rev()).toBe(0);
    expect(tiptapClient.getHistoryInfo(DOC).canUndo).toBe(false);
  });
});

describe('footer line range', () => {
  test.each([
    ['x\na\nb\nc\ny', 2, ['a', 'b', 'c'], 'lines 5-7 | Δlines +3'],
    ['abc', 1, ['abc', 'abc'], 'lines 2-3 | Δlines +2']
  ])('covers inserted lines that repeat neighbours (%j)', async (doc, line, lines, footer) => {
    create(doc);
    expect(await edit({ operation: 'insert_lines', line, lines })).toContain(footer);
  });

  test('section.duplicate reports the whole copy', async () => {
    create('## S\n\ntext\n');
    const out = await call('section', { operation: 'duplicate', path: 'S', newTitle: 'S2' });
    expect(out).toContain('lines 5-8 | Δlines +4');
  });
});

describe('search', () => {
  test('get_changes lists only the changed lines', async () => {
    create('a\nb\nc');
    await edit({ operation: 'insert_lines', line: 2, lines: ['new'] });
    expect(await call('search', { operation: 'get_changes' })).toBe('Changed lines: 2');
  });

  test('get_changes reports where lines were deleted', async () => {
    create('a\nb\nc');
    await edit({ operation: 'delete_lines', startLine: 2, endLine: 2 });
    expect(await call('search', { operation: 'get_changes' })).toBe('Changed lines: 2');
  });

  test('find_text finds multi-line text like delete_matches does', async () => {
    create('x foo\nbar y');
    const out = await call('search', { operation: 'find_text', searchText: 'foo\nbar' });
    expect(out).toStartWith('1 match\n');
    expect(out).toContain('L1:C3');
    expect(out).toContain('«foo\\nbar»');
  });
});

describe('navigate.expand_selection', () => {
  const expand = (r: unknown, rangeLevel?: string) =>
    call('navigate', { operation: 'expand_selection', range: r, rangeLevel });

  test.each([
    ['word', range(1, 1, 1, 4), '1:1 to 1:6'],
    ['sentence', range(2, 2, 2, 3), '2:1 to 2:5'],
    ['paragraph', range(1, 1, 1, 4), '1:1 to 2:13']
  ])('honours rangeLevel %s', async (level, input, expected) => {
    create('hello world\nOne. Two three.\n\nlast');
    if (level === 'sentence') {
      tiptapClient.setContent(DOC, 'first\nOne. Two three.');
      expect(await expand(range(2, 6, 2, 8), level)).toContain('2:6 to 2:16');
      return;
    }
    tiptapClient.setContent(DOC, 'hello world\nsecond. line\n\nlast');
    const want = level === 'paragraph' ? '1:1 to 2:13' : expected;
    expect(await expand(input, level)).toContain(want);
  });

  test('never shrinks a multi-line selection', async () => {
    create('a long first line here\nsecond line');
    expect(await expand(range(1, 20, 2, 2))).toContain('1:1 to 2:12');
  });
});

describe('large replace_all', () => {
  const lines = Array.from({ length: 30_000 }, (_, i) => `foo line ${i}`);

  test('is fast, correct and undoes in one step', () => {
    create(lines.join('\n'));
    const started = performance.now();
    expect(tiptapClient.replaceAll(DOC, 'foo', 'barbaz')).toBe(30_000);
    tiptapClient.undo(DOC);
    expect(performance.now() - started).toBeLessThan(4000);
    expect(text()).toBe(lines.join('\n'));
  }, 60_000);

  test('keeps multi-line matches and untouched blocks intact', () => {
    const html = '<p>a <strong>b</strong></p>' + '<p>x</p><p>y</p>'.repeat(300) + '<p>end</p>';
    tiptapClient.createDocument(DOC, html, 'html');
    expect(tiptapClient.replaceAll(DOC, 'x\ny', 'z\nw\nv')).toBe(300);
    expect(text()).toBe(['a b', ...Array(300).fill('z\nw\nv'), 'end'].join('\n'));
    expect(tiptapClient.getContent(DOC, 'html')).toStartWith('<p>a <strong>b</strong></p>');
  });
});
