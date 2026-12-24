import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

const ID = 'receipts';
const create = (text: string) => tiptapClient.createDocument(ID, text);
const call = async (tool: string, args: Record<string, unknown>) =>
  (
    (await wrapHandler(toolRegistry[tool].handler)({ documentId: ID, ...args })) as {
      content: { text: string }[];
    }
  ).content[0].text;
const DOC = '# A\n\n## Old\n\n[1](#old)\n\ntext\n\n[2](#old)\n\nmore\n\n[3](#old)\n';

afterEach(() => tiptapClient.cleanup());

describe('receipts answer the verify question', () => {
  test('a rename lists every changed line', async () => {
    create(DOC);
    const out = await call('section', { operation: 'rename', path: 'Old', newTitle: 'New' });
    for (const line of ['L3: ## New', 'L5: [1](#new)', 'L9: [2](#new)', 'L13: [3](#new)']) {
      expect(out).toContain(line);
    }
    expect(out).toContain('no links to the old anchor remain');
  });

  test('a rename that leaves links says so', async () => {
    create(DOC);
    const args = { operation: 'rename', path: 'Old', newTitle: 'New', fixLinks: false };
    expect(await call('section', args)).toContain('3 link(s) to #old remain');
  });

  test('a scoped replace names the section', async () => {
    create(DOC);
    const args = { operation: 'replace_unique', find: 'more', with: 'less', within: 'Old' };
    expect(await call('edit', args)).toContain('the only match in [A > Old]');
  });

  test('a sequence shows the line each step left', async () => {
    create('a\nb\nc');
    const step = (find: string, w: string) => ({
      tool: 'edit',
      operation: 'replace_unique',
      params: { find, with: w }
    });
    const out = await call('execute_sequence', { operations: [step('a', 'A'), step('c', 'C')] });
    expect(out).toContain('replaced at 1:1\nL1: A');
    expect(out).toContain('replaced at 3:1\nL3: C');
  });

  test('a long bulk preview groups identical changes', async () => {
    create(Array.from({ length: 30 }, () => 'the cat').join('\n'));
    const args = { operation: 'bulk', pattern: 'cat', replacement: 'dog', maxPreview: 60 };
    const out = await call('edit', args);
    expect(out).toContain('(x30: L1,2,3');
    expect(out.match(/->/g)).toHaveLength(1);
  });

  test('a long bulk preview shows a match inside another word', async () => {
    create('the cat\nthe category\nthe cat\nthe cat\nthe cat');
    const args = { operation: 'bulk', pattern: 'cat', replacement: 'dog', maxPreview: 20 };
    const out = await call('edit', args);
    expect(out).toContain('L2: the category -> the dogegory');
    expect(out).toContain('(x4: L1,3,4,5)');
  });

  test('a rename counts the links it could not rewrite', async () => {
    create('## Old\n\n[1](#old)\n<a href="#old">2</a>\n[3](#Old)\n`[code](#old)`\n');
    const out = await call('section', { operation: 'rename', path: 'Old', newTitle: 'New' });
    expect(out).toContain('2 link(s) to #old remain');
    expect(out).not.toContain('no links to the old anchor remain');
  });

  test('links that now mean another heading of that title are not reported as left over', async () => {
    create('# T\n\n## Old\n\n[a](#old) [b](#old-1)\n\n## Old\n');
    const out = await call('section', { operation: 'rename', path: 'Old#1', newTitle: 'New' });
    expect(out).toContain('#old now names another heading');
    expect(out).not.toContain('remain');
  });

  test('a copy into another file says the source is unchanged', async () => {
    create('# A\n\n## B\n\nbody\n');
    tiptapClient.createDocument('other', '');
    const args = { operation: 'duplicate', path: 'B', toDocumentId: 'other', atEnd: true };
    expect(await call('section', args)).toContain('source unchanged');
  });
});
