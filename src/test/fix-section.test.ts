/**
 * Regression tests: section operations never change bytes outside what was asked
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sectionTool } from '../tools/section';
import { tiptapClient } from '../tiptap/client';

const A = 'fix-a';
const B = 'fix-b';

const run = async (args: Record<string, unknown>): Promise<string> =>
  (
    (await sectionTool.handler({ documentId: A, ...args } as never)) as {
      content: { text: string }[];
    }
  ).content[0].text;
const text = (id = A) => tiptapClient.getContent(id, 'text');
const create = (content: string, id = A) => tiptapClient.createDocument(id, content);

afterEach(() => tiptapClient.cleanup());

describe('concat', () => {
  test.each([
    ['both end in newline', '# X\n\nx\n', '# Y\n\ny\n', '# X\n\nx\n\n# Y\n\ny\n'],
    ['only target does', '# X\n', '# Y', '# X\n\n# Y\n'],
    ['only source does', '# X', '# Y\n', '# X\n\n# Y\n'],
    ['target has extra blanks', 'x\n\n\n', 'y', 'x\n\n\ny\n']
  ])('%s', async (_name, target, source, expected) => {
    create(target);
    create(source, B);
    await run({ operation: 'concat', fromDocumentIds: [B] });
    expect(text()).toBe(expected);
  });
});

describe('replace_body', () => {
  test('get bodyOnly then replace_body is identity', async () => {
    const doc = '## A\n\n\na\n\n## B\n';
    create(doc);
    const body = await run({ operation: 'get', path: 'A', bodyOnly: true });
    await run({ operation: 'replace_body', path: 'A', text: body });
    expect(text()).toBe(doc);
  });

  test('keeps the blank runs around the body', async () => {
    create('# T\n\nx\n\n## A\n\na\n\n## B\nb\n');
    await run({ operation: 'replace_body', path: 'A', text: 'new' });
    expect(text()).toBe('# T\n\nx\n\n## A\n\nnew\n\n## B\nb\n');
  });

  test('an empty section keeps its separator after the new body', async () => {
    create('## A\n\n## B\n');
    await run({ operation: 'replace_body', path: 'A', text: 'x' });
    expect(text()).toBe('## A\nx\n\n## B\n');
  });
});

const SPACED = 'intro\n\n\n## A\n\na\n\n\n## B\n\nb\n\n\n## C\n\nc\n\n\n';

describe('seams', () => {
  test('move the last section up keeps blank runs and the file tail', async () => {
    create(SPACED);
    await run({ operation: 'move', path: 'C', before: 'B' });
    expect(text()).toBe('intro\n\n\n## A\n\na\n\n\n## C\n\nc\n\n\n## B\n\nb\n\n\n');
  });

  test('move to the end keeps blank runs and the file tail', async () => {
    create(SPACED);
    await run({ operation: 'move', path: 'B', atEnd: true });
    expect(text()).toBe('intro\n\n\n## A\n\na\n\n\n## C\n\nc\n\n\n## B\n\nb\n\n\n');
  });

  test('moving a section to where it already is changes nothing', async () => {
    create('x\n## A\n\n\n');
    await run({ operation: 'move', path: 'A', atEnd: true });
    expect(text()).toBe('x\n## A\n\n\n');
  });

  test('swap and move separate only the seams they create', async () => {
    create('p\nq\n## A\na\n## B\nb\n## C\n');
    await run({ operation: 'swap', path: 'A', with: 'B' });
    expect(text()).toBe('p\nq\n\n## B\nb\n\n## A\na\n\n## C\n');
    await run({ operation: 'move', path: 'B', after: 'A' });
    expect(text()).toBe('p\nq\n\n## A\na\n\n## B\nb\n\n## C\n');
  });

  test('cross-document move keeps the source tail and target newline', async () => {
    create('## A\n\na\n\n\n## B\n\nb\n\n\n');
    create('# T\n\nbody\n', B);
    await run({ operation: 'move', path: 'B', toDocumentId: B, atEnd: true });
    expect(text()).toBe('## A\n\na\n\n\n');
    expect(text(B)).toBe('# T\n\nbody\n\n\n## B\n\nb\n');
  });

  test.each([
    ['delete', {}, 'intro para\n\nTitle\n=====\nt\n'],
    ['move', { atEnd: true }, 'intro para\n\nTitle\n=====\nt\n\n## A\nbody\n']
  ])('%s does not merge text into a following setext heading', async (operation, to, expected) => {
    create('intro para\n## A\nbody\n\nTitle\n=====\nt\n');
    if (operation === 'move') create('intro para\n## A\nbody\n\nTitle\n-----\nt\n', B);
    await run({ operation, path: 'A', ...to });
    if (operation === 'delete') expect(text()).toBe(expected);
    else expect(text()).toStartWith('intro para\n\nTitle\n=====\n');
  });
});

describe('anchors', () => {
  const DUPS = '## P\n### Setup\n## Q\n### Setup\n## R\n### Setup\n';
  const LINKS = '[p](#setup) [q](#setup-1) [r](#setup-2)\n';

  test('move remaps duplicate-heading anchors', async () => {
    create(LINKS + DUPS);
    const out = await run({ operation: 'move', path: 'Q', before: 'P' });
    expect(text()).toStartWith('[p](#setup-1) [q](#setup) [r](#setup-2)\n');
    expect(out).toContain('2 links updated');
  });

  test('delete remaps survivors and reports links to deleted headings', async () => {
    create(LINKS + DUPS);
    const out = await run({ operation: 'delete', path: 'P' });
    expect(text()).toStartWith('[p](#setup) [q](#setup) [r](#setup-1)\n');
    expect(out).toContain('1 link(s) point to deleted headings');
  });

  test('duplicate before the original keeps links on the original', async () => {
    create('[a](#a)\n## A\n## Z\n');
    await run({ operation: 'duplicate', path: 'A', newTitle: 'a!', before: 'A' });
    expect(text()).toStartWith('[a](#a-1)\n');
  });

  test('fixLinks false leaves them alone', async () => {
    create(LINKS + DUPS);
    await run({ operation: 'move', path: 'Q', before: 'P', fixLinks: false });
    expect(text()).toStartWith(LINKS);
  });

  test('rename skips front matter and comments, handles titles and angle brackets', async () => {
    const opaque = '---\nx: "[l](#a)"\n---\n<!--\n[c](#a)\n-->\n';
    create(`${opaque}## a\n[a](#a "t") [b](<#a>)\n`);
    const out = await run({ operation: 'rename', path: 'a', newTitle: 'z' });
    expect(text()).toBe(`${opaque}## z\n[a](#z "t") [b](<#z>)\n`);
    expect(out).toContain('2 links updated');
  });
});

describe('titles', () => {
  test.each([
    ['## Z', '## Z', 'Z'],
    ['Learn C #', '## Learn C # #', 'Learn C #'],
    ['Learn C#', '## Learn C#', 'Learn C#']
  ])('rename to %s', async (newTitle, line, parsed) => {
    create('## A\n');
    await run({ operation: 'rename', path: 'A', newTitle });
    expect(text()).toBe(`${line}\n`);
    expect(tiptapClient.getTableOfContents(A)[0].text).toBe(parsed);
  });

  test('duplicate rejects a sibling title', async () => {
    create('# T\n## A\na\n');
    await expect(run({ operation: 'duplicate', path: 'A', newTitle: 'a' })).rejects.toThrow(
      /sibling/
    );
    expect(text()).toBe('# T\n## A\na\n');
  });

  test('duplicate siblings are addressable by ordinal', async () => {
    create('# T\n## A\none\n## A\ntwo\n');
    await expect(run({ operation: 'get', path: 'A' })).rejects.toThrow(/'A#2'/);
    expect(await run({ operation: 'get', path: 'T > A#2', bodyOnly: true })).toBe('two\n');
  });
});

describe('replies', () => {
  test.each([
    ['## A\na\n\n\n\n## B\nb\n\n\n\n## C\nc', 'B', 5],
    ['## A\na\n## B\nb\n## C\nc', 'B', 4],
    ['# T\n\nx\n\n## A\na\n\n## B\nb\n', 'B', 3]
  ])('duplicate reports the real range', async (doc, path, added) => {
    create(doc);
    const before = text().split('\n').length;
    const out = await run({ operation: 'duplicate', path, newTitle: 'B2' });
    const start = text().split('\n').indexOf('## B2') + 1;
    expect(text().split('\n').length - before).toBe(added);
    expect(out).toContain(`(${added} lines incl. blank lines) -> L${start}-${start + 1}`);
  });

  test('duplicate to another document defaults to the end', async () => {
    create('## S\n\ntext\n');
    create('# T\n\nbody\n', B);
    const out = await run({ operation: 'duplicate', path: 'S', toDocumentId: B });
    expect(text(B)).toBe('# T\n\nbody\n\n## S\n\ntext\n');
    expect(out).toContain("(3 lines) -> 'fix-b' L5-7");
  });

  test('split_by_heading reports content outside the parts', async () => {
    create('pre\n\n## x\nxx\n# Two\nintro2\n## y\nyy\n');
    const out = await run({ operation: 'split_by_heading', level: 2 });
    expect(out).toContain('skipped 1 preamble');
    expect(out).toContain('not copied: L5-6');
  });
});
