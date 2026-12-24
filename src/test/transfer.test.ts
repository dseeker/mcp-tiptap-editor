import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import * as fc from 'fast-check';
import { tiptapClient } from '../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../tools/index.js';

const DOC = [
  '# Book',
  '',
  '## One',
  '',
  'First note.',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  'Tail of one.',
  '',
  '## Two',
  '',
  'Contact the desk.',
  '',
  '- x',
  '- y',
  '',
  '## Three',
  '',
  'Last line.',
  ''
].join('\n');

type Result = { content: Array<{ text: string }> };
async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = toolRegistry[name];
  const run = wrapHandler(tool.handler, tool.confirmation);
  return ((await run(args)) as Result).content.map((c) => c.text).join('\n');
}
const clip = (operation: string, args: Record<string, unknown>, documentId = 'd') =>
  call('clipboard', { documentId, operation, ...args });
const text = (id = 'd') => tiptapClient.getContent(id, 'text') as string;
const cleanup = () => tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));

beforeEach(() => {
  tiptapClient.createDocument('d', DOC);
});
afterEach(cleanup);

describe('clipboard: cut or copy with a destination', () => {
  test('copies lines to the end of a section, set off by blank lines, in one undo step', async () => {
    const reply = await clip('copy_text', { startLine: 7, endLine: 9, into: ['Two'] });
    expect(text()).toBe(DOC.replace('- y\n', '- y\n\n```js\nconst a = 1;\n```\n'));
    expect(reply).toContain('to L20-22 [Book > Two]');
    await call('history', { documentId: 'd', operation: 'undo' });
    expect(text()).toBe(DOC);
  });

  test('copies to several headings at once, right below them', async () => {
    await clip('copy_text', { find: 'First note.', into: ['Two', 'Three'], at: 'start' });
    expect(text()).toBe(
      DOC.replace('## Two\n', '## Two\n\nFirst note.\n').replace(
        '## Three\n',
        '## Three\n\nFirst note.\n'
      )
    );
  });

  test('moves a quoted passage and leaves no doubled blank line', async () => {
    await clip('cut_text', { find: 'First note.', through: '```\n', into: ['Two'], at: 'start' });
    expect(text()).toBe(
      DOC.replace('First note.\n\n```js\nconst a = 1;\n```\n\n', '').replace(
        '## Two\n',
        '## Two\n\nFirst note.\n\n```js\nconst a = 1;\n```\n'
      )
    );
  });

  test('moves the last block of the file and keeps the final newline', async () => {
    await clip('cut_text', { find: 'Last line.', into: ['One'], at: 'start' });
    expect(text()).toBe(
      DOC.replace('\n\nLast line.\n', '\n').replace('## One\n', '## One\n\nLast line.\n')
    );
  });

  test('moves part of a line into another one, one space around it', async () => {
    tiptapClient.createDocument('p', 'Keep this. Then that. And more.\n\nCall us.\n');
    await clip('cut_text', { find: 'Then that.', after: 'Call us.' }, 'p');
    expect(text('p')).toBe('Keep this. And more.\n\nCall us. Then that.\n');
    await clip('cut_text', { find: 'And more.', after: 'Keep' }, 'p');
    expect(text('p')).toBe('Keep And more. this.\n\nCall us. Then that.\n');
    await clip('cut_text', { find: 'Then that.', after: 'this.' }, 'p');
    expect(text('p')).toBe('Keep And more. this. Then that.\n\nCall us.\n');
  });

  test('moves part of a line to a section as its own paragraph', async () => {
    tiptapClient.createDocument('p', '# A\n\nOne. Two.\n\n# B\n\nb\n');
    await clip('cut_text', { find: 'Two.', into: ['B'] }, 'p');
    expect(text('p')).toBe('# A\n\nOne.\n\n# B\n\nb\n\nTwo.\n');
  });

  test('puts no blank line between list items', async () => {
    await clip('copy_text', { startLine: 17, endLine: 17, after: '- y' });
    expect(text()).toBe(DOC.replace('- y\n', '- y\n- x\n'));
  });

  test('a section end named twice gets one copy', async () => {
    tiptapClient.createDocument('p', '# A\n\na\n\n## Sub\n\ns\n');
    await clip('copy_text', { startLine: 3, endLine: 3, into: ['A', 'Sub'] }, 'p');
    expect(text('p')).toBe('# A\n\na\n\n## Sub\n\ns\n\na\n');
  });

  test('moves to the end of another document', async () => {
    tiptapClient.createDocument('e', '# E\n\ne\n');
    const reply = await clip('cut_text', { startLine: 7, endLine: 9, toDocumentId: 'e' });
    expect(text('e')).toBe('# E\n\ne\n\n```js\nconst a = 1;\n```\n');
    expect(text()).toBe(DOC.replace('```js\nconst a = 1;\n```\n\n', ''));
    expect(reply).toContain("in 'e'");
  });

  test('names a neighbouring line that was left out', async () => {
    const reply = await clip('copy_text', { startLine: 17, endLine: 17, into: ['Three'] });
    expect(reply).toContain('not included: L18 "- y" directly below');
  });

  test('refuses what would damage the text, and changes nothing', async () => {
    const refused: [Record<string, unknown>, RegExp][] = [
      [{ startLine: 7, endLine: 8, into: ['Two'] }, /code fence/],
      [{ startLine: 5, endLine: 11, after: 'const a = 1;' }, /inside the text to cut/],
      [{ startLine: 5, endLine: 5, find: 'First', into: ['Two'] }, /one source/],
      [{ find: 'First note.', through: '', into: ['Two'] }, /through is empty/],
      [{ find: 'First note.', through: 'nowhere', into: ['Two'] }, /no match for through/],
      [{ find: 'First note.', into: ['Two'], after: '- x' }, /not both/],
      [{ find: 'First note.', at: 'start' }, /at start needs into/],
      [{ find: 'First note.', occurrence: 1 }, /occurrence needs after/],
      [{ startLine: 5, endLine: 5, through: 'x', into: ['Two'] }, /need find/],
      [{ find: 'First note.', into: ['Nope'] }, /heading not found/]
    ];
    for (const [args, message] of refused) {
      await expect(clip('cut_text', args)).rejects.toThrow(message);
      expect(text()).toBe(DOC);
    }
  });

  test('a move keeps every text line once, a copy adds the block only', async () => {
    const lines = fc.array(fc.constantFrom('', 'a', 'b', '- i', '- j', '| t |', '> q'), {
      minLength: 1,
      maxLength: 8
    });
    const words = (t: string) => t.split('\n').filter(Boolean).sort();
    await fc.assert(
      fc.asyncProperty(lines, lines, fc.boolean(), fc.boolean(), async (one, two, cut, start) => {
        cleanup();
        const doc = ['# A', ...one, '# B', ...two].join('\n');
        tiptapClient.createDocument('d', doc);
        const block = one.filter(Boolean);
        const args = {
          startLine: 2,
          endLine: one.length + 1,
          into: ['B'],
          at: start ? 'start' : 'end'
        };
        if (block.length === 0) {
          await expect(clip(cut ? 'cut_text' : 'copy_text', args)).rejects.toThrow(/blank/);
          return;
        }
        await clip(cut ? 'cut_text' : 'copy_text', args);
        expect(words(text())).toEqual(words([doc, ...(cut ? [] : block)].join('\n')));
      }),
      { numRuns: 100 }
    );
  });
});

describe('clipboard: paste with a destination', () => {
  test('cut, then paste at a heading', async () => {
    const cut = await clip('cut_text', { startLine: 5, endLine: 5 });
    expect(text()).toBe(DOC.replace('First note.\n\n', ''));
    expect(cut).toContain('Next: paste_text');
    await clip('paste_text', { into: ['Two', 'Three'], at: 'start' });
    expect(text()).toContain('## Two\n\nFirst note.\n\nContact');
    expect(text()).toContain('## Three\n\nFirst note.\n\nLast');
  });

  test('part of a line is pasted into a line, a whole line as a block', async () => {
    await clip('copy_text', { find: 'note.' });
    await clip('paste_text', { after: 'Contact the desk.', within: 'Two' });
    expect(text()).toContain('Contact the desk. note.\n\n- x');
    await clip('copy_text', { find: 'Tail of one.' });
    await clip('paste_text', { after: 'Last line.' });
    expect(text()).toEndWith('Last line.\n\nTail of one.\n');
  });

  test('across files only when the call says so', async () => {
    tiptapClient.createDocument('e', '# E\n');
    await clip('copy_text', { startLine: 5, endLine: 5 });
    await expect(clip('paste_text', { at: 'end' }, 'e')).rejects.toThrow(
      /'d' has a copy: call this with its documentId, and toDocumentId 'e'/
    );
    await expect(clip('paste_block', { line: 1 }, 'e')).rejects.toThrow(/section duplicate/);
    expect(text('e')).toBe('# E\n');
    await clip('paste_text', { toDocumentId: 'e' });
    expect(text('e')).toBe('# E\n\nFirst note.\n');
    await clip('paste_text', { toDocumentId: 'e', position: { line: 1, column: 1 } });
    expect(text('e')).toStartWith('First note.# E');
  });

  test('takes one place, and a quoted at, also inside a sequence', async () => {
    await clip('copy_text', { startLine: 5, endLine: 5 });
    for (const args of [{}, { position: { line: 1, column: 1 }, into: ['Two'] }]) {
      await expect(clip('paste_text', args)).rejects.toThrow(/requires: one of/);
    }
    await call('execute_sequence', {
      documentId: 'd',
      operations: [
        { tool: 'clipboard', operation: 'paste_text', params: { into: ['Two'], at: '"start"' } }
      ]
    });
    expect(text()).toContain('## Two\n\nFirst note.\n');
  });

  test('mapped sequences translate the lines of a copy', async () => {
    await call('execute_sequence', {
      documentId: 'd',
      mode: 'mapped',
      operations: [
        { tool: 'edit', operation: 'insert_lines', params: { line: 1, lines: ['new', ''] } },
        {
          tool: 'clipboard',
          operation: 'copy_text',
          params: { startLine: 5, endLine: 5, into: ['Three'] }
        }
      ]
    });
    expect(text()).toEndWith('Last line.\n\nFirst note.\n');
  });

  test('a whole file points to section concat, a section to the section tool', async () => {
    tiptapClient.createDocument('e', '# E\n');
    expect(await clip('copy_text', { startLine: 1, endLine: 1 }, 'e')).toContain('section concat');
    await expect(clip('copy_block', { headingText: 'Two', toDocumentId: 'e' })).rejects.toThrow(
      /section duplicate, path 'Two', toDocumentId 'e'/
    );
  });
});

describe('split_by_heading toFiles', () => {
  let dir: string;
  let id: string;
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  beforeEach(() => {
    dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-split-'));
    id = relative(process.cwd(), join(dir, 'g.md'));
    writeFileSync(join(dir, 'g.md'), '## Set up\r\n\r\na\r\n\r\n## Use\r\n\r\nb\r\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const split = (pattern: string, more = {}) =>
    call('section', {
      operation: 'split_by_heading',
      documentId: id,
      toFiles: relative(process.cwd(), join(dir, pattern)),
      ...more
    });

  test('writes one file per heading, with the line endings of the source', async () => {
    const reply = await split('p-{n}.md');
    expect(read('p-1.md')).toBe('## Set up\r\n\r\na\r\n');
    expect(read('p-2.md')).toBe('## Use\r\n\r\nb\r\n');
    expect(read('g.md')).toBe('## Set up\r\n\r\na\r\n\r\n## Use\r\n\r\nb\r\n');
    expect(reply).toContain('saved 2 files');
    await split('{slug}.md');
    expect(read('set-up.md')).toBe(read('p-1.md'));
  });

  test('the new files are open and auto-saved', async () => {
    await split('p-{n}.md');
    const part = relative(process.cwd(), join(dir, 'p-1.md'));
    await call('section', {
      operation: 'rename',
      documentId: part,
      path: 'Set up',
      newTitle: 'Install'
    });
    expect(read('p-1.md')).toStartWith('## Install\r\n');
  });

  test('refuses all of it when one file exists or the pattern names no text file', async () => {
    writeFileSync(join(dir, 'p-2.md'), 'mine\n');
    await expect(split('p-{n}.md')).rejects.toThrow(/cannot create/);
    expect(read('p-2.md')).toBe('mine\n');
    expect(existsSync(join(dir, 'p-1.md'))).toBe(false);
    await expect(split('part.md')).rejects.toThrow(/needs \{n\} or \{slug\}/);
    await expect(split('p-{n}.js')).rejects.toThrow(/cannot create/);
    await expect(split('q-{n}.md', { idPrefix: 'q' })).rejects.toThrow(/not both/);
  });
});

test('section.get and extract_code give line numbers of the file', async () => {
  const section = await call('section', { documentId: 'd', operation: 'get', path: 'Two' });
  expect(section).toContain('[lines 13-19 of the file');
  const code = await call('structure', { documentId: 'd', operation: 'extract_code' });
  expect(code).toContain('Line 7-9 (js)');
});
