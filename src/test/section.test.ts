/**
 * Tests for every operation of the section tool
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sectionTool } from '../tools/section';
import { historyTool } from '../tools/history';
import { tiptapClient } from '../tiptap/client';

const A = 'sec-a';
const B = 'sec-b';

const run = (args: Record<string, unknown>) =>
  sectionTool.handler({ documentId: A, ...args } as never) as Promise<{
    content: { text: string }[];
  }>;
const msg = async (args: Record<string, unknown>) => (await run(args)).content[0].text;
const text = (id = A) => tiptapClient.getContent(id, 'text').replace(/\n+$/, '');

const DOC = [
  '# Guide',
  'intro',
  '## Setup',
  'setup text',
  '### Install',
  'npm i',
  '## Usage',
  'use it',
  '## Notes',
  'note'
].join('\n');

describe('section tool', () => {
  afterEach(() => tiptapClient.cleanup());

  test('get returns section incl. nested, bodyOnly drops heading', async () => {
    tiptapClient.createDocument(A, DOC);
    expect(await msg({ operation: 'get', path: 'setup' })).toBe(
      '## Setup\nsetup text\n### Install\nnpm i'
    );
    expect(await msg({ operation: 'get', path: 'Setup > Install', bodyOnly: true })).toBe('npm i');
  });

  test('get truncates long sections', async () => {
    tiptapClient.createDocument(A, `# T\n${'x'.repeat(9000)}`);
    const out = await msg({ operation: 'get', path: 'T' });
    expect(out.endsWith('[truncated]')).toBe(true);
    expect(out.length).toBeLessThan(8100);
  });

  test('unknown path lists nearest headings', async () => {
    tiptapClient.createDocument(A, DOC);
    await expect(run({ operation: 'get', path: 'Setup guide' })).rejects.toThrow(
      /not found[\s\S]*L3 Setup/
    );
  });

  test('ambiguous path lists candidates', async () => {
    tiptapClient.createDocument(A, '# A\n## Dup\nx\n# B\n## Dup\ny');
    await expect(run({ operation: 'get', path: 'Dup' })).rejects.toThrow(
      /2 headings[\s\S]*L2 Dup[\s\S]*L5 Dup/
    );
    expect(await msg({ operation: 'get', path: 'B > Dup', bodyOnly: true })).toBe('y');
  });

  test('missing params are reported', async () => {
    tiptapClient.createDocument(A, DOC);
    await expect(run({ operation: 'replace_body', path: 'Setup' })).rejects.toThrow(
      /requires: text/
    );
  });

  test('replace_body keeps heading and replaces the rest (incl. nested)', async () => {
    tiptapClient.createDocument(A, DOC);
    await run({ operation: 'replace_body', path: 'Setup', text: 'new\nbody\n' });
    expect(text()).toBe(
      [
        '# Guide',
        'intro',
        '## Setup',
        'new',
        'body',
        '## Usage',
        'use it',
        '## Notes',
        'note'
      ].join('\n')
    );
  });

  test('move keeps indented code and nested lists byte-exact', async () => {
    const body = [
      '## A',
      '```py',
      'def f():',
      '    return  1',
      '```',
      '- x',
      '  - y  ',
      '## B',
      'b'
    ];
    tiptapClient.createDocument(A, body.join('\n'));
    await run({ operation: 'move', path: 'A', after: 'B' });
    expect(text()).toBe(['## B', 'b', '', ...body.slice(0, 7)].join('\n'));
  });

  test('delete removes the section', async () => {
    tiptapClient.createDocument(A, DOC);
    expect(await msg({ operation: 'delete', path: 'Usage' })).toBe("deleted 'Usage' (2 lines)");
    expect(text()).not.toContain('use it');
    expect(text()).toContain('## Notes');
  });

  test('move down (after) and up (before)', async () => {
    tiptapClient.createDocument(A, DOC);
    const out = await msg({ operation: 'move', path: 'Setup', after: 'Usage' });
    expect(out).toContain("moved 'Setup' (4 lines)");
    expect(text().split('\n').slice(2)).toEqual([
      '## Usage',
      'use it',
      '',
      '## Setup',
      'setup text',
      '### Install',
      'npm i',
      '',
      '## Notes',
      'note'
    ]);
    await run({ operation: 'move', path: 'Notes', before: 'Usage' });
    expect(text().split('\n').slice(3, 7)).toEqual(['## Notes', 'note', '', '## Usage']);
  });

  test('move into itself errors', async () => {
    tiptapClient.createDocument(A, DOC);
    await expect(
      run({ operation: 'move', path: 'Setup', after: 'Setup > Install' })
    ).rejects.toThrow(/into or after itself/);
    await expect(run({ operation: 'move', path: 'Setup', before: 'Install' })).rejects.toThrow(
      /into or after itself/
    );
  });

  test('undo after move restores', async () => {
    tiptapClient.createDocument(A, DOC);
    const before = text();
    await run({ operation: 'move', path: 'Setup', after: 'Usage' });
    expect(text()).not.toBe(before);
    await historyTool.handler({ documentId: A, operation: 'undo' } as never);
    expect(text()).toBe(before);
  });

  test('cross-document move and duplicate', async () => {
    tiptapClient.createDocument(A, DOC);
    tiptapClient.createDocument(B, '# Other\n## Z\nzed');
    await run({ operation: 'move', path: 'Usage', toDocumentId: B, before: 'Z' });
    expect(text(B)).toBe('# Other\n\n## Usage\nuse it\n\n## Z\nzed');
    expect(text()).not.toContain('Usage');
    await run({
      operation: 'duplicate',
      path: 'Notes',
      toDocumentId: B,
      atEnd: true,
      newTitle: 'Copy'
    });
    expect(text(B).endsWith('\n\n## Copy\nnote')).toBe(true);
    expect(text()).toContain('## Notes');
  });

  test('duplicate in same doc defaults to after original', async () => {
    tiptapClient.createDocument(A, DOC);
    await run({ operation: 'duplicate', path: 'Usage', newTitle: 'Usage 2' });
    expect(text().split('\n').slice(6, 11)).toEqual([
      '## Usage',
      'use it',
      '',
      '## Usage 2',
      'use it'
    ]);
  });

  test('swap exchanges sections; nested swap errors', async () => {
    tiptapClient.createDocument(A, DOC);
    await run({ operation: 'swap', path: 'Setup', with: 'Usage' });
    expect(text().split('\n').slice(3)).toEqual([
      '## Usage',
      'use it',
      '',
      '## Setup',
      'setup text',
      '### Install',
      'npm i',
      '',
      '## Notes',
      'note'
    ]);
    await expect(run({ operation: 'swap', path: 'Setup', with: 'Install' })).rejects.toThrow(
      /nested/
    );
  });

  test('concat appends other documents', async () => {
    tiptapClient.createDocument(A, '# A\none');
    tiptapClient.createDocument(B, '# B\ntwo');
    await run({ operation: 'concat', fromDocumentIds: [B] });
    expect(text()).toBe('# A\none\n\n# B\ntwo');
  });

  test('split_by_heading creates one doc per heading', async () => {
    tiptapClient.createDocument(A, DOC.replace('# Guide', '# Guide\n').concat('\n# Two\nbody'));
    const out = await msg({ operation: 'split_by_heading', idPrefix: 'part' });
    expect(out).toBe(
      'created 2 documents: part-1, part-2\n12 non-blank lines split off unaltered, source unchanged'
    );
    expect(text('part-2')).toBe('# Two\nbody');
    expect(text('part-1')).toContain('## Notes');
  });

  test('split_by_heading respects the document limit', async () => {
    process.env.TIPTAP_MAX_DOCUMENTS = '2';
    try {
      tiptapClient.createDocument(A, '# 1\na\n# 2\nb\n# 3\nc');
      await expect(run({ operation: 'split_by_heading' })).rejects.toThrow(/document limit/);
    } finally {
      delete process.env.TIPTAP_MAX_DOCUMENTS;
    }
  });

  test('headings with < & > are addressable', async () => {
    tiptapClient.createDocument(A, '# Top\n## Use <T> & more\nbody\n## Other\nx');
    expect(await msg({ operation: 'get', path: 'Use <T> & more', bodyOnly: true })).toBe('body');
    await run({ operation: 'move', path: 'Use <T> & more', after: 'Other' });
    expect(text()).toBe('# Top\n## Other\nx\n\n## Use <T> & more\nbody');
  });

  test('size limit blocks oversized replace_body', async () => {
    process.env.TIPTAP_MAX_DOCUMENT_BYTES = '200';
    try {
      tiptapClient.createDocument(A, '# T\nx');
      await expect(
        run({ operation: 'replace_body', path: 'T', text: 'y'.repeat(500) })
      ).rejects.toThrow(/limit/);
    } finally {
      delete process.env.TIPTAP_MAX_DOCUMENT_BYTES;
    }
  });

  test('same-document duplicate requires newTitle', async () => {
    tiptapClient.createDocument(A, DOC);
    await expect(run({ operation: 'duplicate', path: 'Usage' })).rejects.toThrow(/newTitle/);
  });

  test('split_by_heading precheck leaves no partial docs and reports preamble', async () => {
    tiptapClient.createDocument(A, 'pre\n# 1\na\n# 2\nb');
    tiptapClient.createDocument('p-2', 'taken');
    await expect(run({ operation: 'split_by_heading', idPrefix: 'p' })).rejects.toThrow(/exist/);
    expect(tiptapClient.listDocuments()).not.toContain('p-1');
    expect(await msg({ operation: 'split_by_heading', idPrefix: 'q' })).toContain(
      'skipped 1 preamble'
    );
  });

  test('cross-document move restores both docs if the second write fails', async () => {
    tiptapClient.createDocument(A, DOC);
    tiptapClient.createDocument(B, '# Other');
    const real = tiptapClient.setLines.bind(tiptapClient);
    let calls = 0;
    tiptapClient.setLines = ((id: string, c: string) => {
      if (++calls === 2) throw new Error('boom');
      return real(id, c);
    }) as typeof tiptapClient.setLines;
    try {
      await expect(
        run({ operation: 'move', path: 'Usage', toDocumentId: B, atEnd: true })
      ).rejects.toThrow(/boom/);
    } finally {
      tiptapClient.setLines = real;
    }
    expect(text(B)).toBe('# Other');
    expect(text()).toBe(DOC);
  });

  test('move and duplicate keep the file trailing newline', async () => {
    const src = '# T\n\n## A\n\na\n\n## B\n\nb\n';
    for (const args of [
      { operation: 'move', path: 'B', before: 'A' },
      { operation: 'duplicate', path: 'A', newTitle: 'A2' }
    ]) {
      tiptapClient.cleanup();
      tiptapClient.createDocument(A, src);
      await run(args);
      expect(tiptapClient.getContent(A, 'text').endsWith('\n')).toBe(true);
    }
  });
});
