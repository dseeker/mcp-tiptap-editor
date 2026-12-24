import { afterEach, describe, expect, test } from 'bun:test';
import { structureTool } from '../tools/structure';
import { tiptapClient } from '../tiptap/client';

const ID = 'toc-placement';
const DOC = '# Guide\n\nIntro text.\n\n## Setup\n\nsteps\n\n## Use\n\nrun\n';
const create = (text = DOC) => tiptapClient.createDocument(ID, text);
const text = () => tiptapClient.getContent(ID, 'text');
const run = async (args: Record<string, unknown>) =>
  (await structureTool.handler({ documentId: ID, ...args } as never)).content[0].text;
const TOC = '## Table of Contents\n\n- [Guide](#guide)\n  - [Setup](#setup)\n  - [Use](#use)\n';

afterEach(() => tiptapClient.cleanup());

describe('a new table of contents needs no line number', () => {
  test("after:'intro' goes between the intro and the first section", async () => {
    create();
    const out = await run({ operation: 'update_toc', after: 'intro' });
    expect(text()).toBe(DOC.replace('## Setup', `${TOC}\n## Setup`));
    expect(out).toContain('L5-9, 3 entries; after "Intro text.", before "## Setup"');
  });

  test('after a named section, at the end too, keeping CRLF', async () => {
    create('# A\r\n\r\n## B\r\nlast');
    await run({ operation: 'update_toc', after: 'B' });
    expect(text().startsWith('# A\r\n\r\n## B\r\nlast\r\n\r\n## Table of Contents\r\n')).toBe(true);
    expect(text().replace(/\r\n/g, '')).not.toContain('\n');
  });

  test('the named heading is resolved as section paths are', async () => {
    create();
    await run({ operation: 'update_toc', after: 'guide > setup' });
    expect(text()).toContain('steps\n\n## Table of Contents\n');
  });

  test('insertLine stays literal: nothing is added before it', async () => {
    create('# A\ntext\n## B\n');
    await run({ operation: 'update_toc', insertLine: 3 });
    expect(text()).toContain('text\n## Table of Contents\n');
  });

  test('an unknown heading changes nothing', async () => {
    create();
    await expect(run({ operation: 'update_toc', after: 'Nope' })).rejects.toThrow('not found');
    expect(text()).toBe(DOC);
  });
});

describe('validate checks internal links', () => {
  test('reports a link to a missing heading', async () => {
    create(`${DOC}\n[ok](#setup) [bad](#gone)\n`);
    const out = await run({ operation: 'validate' });
    expect(out).toContain('(2 #anchor links checked)');
    expect(out).toContain('no heading for link #gone');
    expect(out).not.toContain('#setup');
  });

  test('headings in lists and quotes, and unquoted ids, are link targets', async () => {
    create(
      '- ## In list\n\n> ## Quoted\n\n<a id=plain></a> [a](#in-list) [b](#quoted) [c](#plain)\n'
    );
    expect(await run({ operation: 'validate' })).toContain('3 #anchor link(s) checked, all match');
  });

  test('says how many links it checked when all resolve', async () => {
    create(`${DOC}\n<a id="x"></a> [a](#x) [b](#Use)\n`);
    expect(await run({ operation: 'validate' })).toBe(
      'Document is valid markdown; 2 #anchor link(s) checked, all match'
    );
  });
});
