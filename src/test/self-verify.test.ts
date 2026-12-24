import { afterEach, describe, expect, test } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index.js';
import { tiptapClient } from '../tiptap/client.js';

type Result = { content: Array<{ text: string }> };

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const run = wrapHandler(toolRegistry[name].handler);
  return ((await run({ documentId: 'd', ...args })) as Result).content[0].text;
}

const create = (content: string) => tiptapClient.createDocument('d', content);
const DOC = '# Book\n\n## One\n\na\n\n### Sub\n\ns\n\n## Two\n\nb\n\n## Six\n\nf';

describe('self-verifying results', () => {
  afterEach(() => tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id)));

  test('move shows the new neighbours', async () => {
    create(DOC);
    const out = await call('section', { operation: 'move', path: 'Six', before: 'Two' });
    expect(out).toContain("; now: after 'One', before 'Two'");
  });

  test('move to the end, and a move that changes nothing', async () => {
    create(DOC);
    const end = await call('section', { operation: 'move', path: 'One', atEnd: true });
    expect(end).toContain("; now: after 'Six'\n");
    const same = await call('section', { operation: 'move', path: 'Two', after: 'Book > Two' })
      .then(() => '')
      .catch((e: Error) => e.message);
    expect(same).toContain('into or after itself');
    const noop = await call('section', { operation: 'move', path: 'Two', before: 'Six' });
    expect(noop).toContain("; now: in 'Book', before 'Six'");
  });

  test('duplicate counts the lines the footer counts', async () => {
    create(DOC);
    const out = await call('section', { operation: 'duplicate', path: 'Two', newTitle: 'Copy' });
    expect(out).toContain('(4 lines incl. blank lines)');
    expect(out).toContain('Δlines +4 ');
  });

  test('replace_body names the subsections it removed', async () => {
    create(DOC);
    const out = await call('section', { operation: 'replace_body', path: 'One', text: 'new' });
    expect(out).toContain("(1 lines); removed subsections: 'Sub'");
  });

  test('replace_body keeps quiet about subsections that stay', async () => {
    create(DOC);
    const text = 'new\n\n### Sub\n\nt';
    const out = await call('section', { operation: 'replace_body', path: 'One', text });
    expect(out).not.toContain('removed');
  });

  test('a rolled-back sequence prints no edit footer', async () => {
    create('a\nb');
    const insert = (line: number) => ({
      tool: 'edit',
      operation: 'insert_text',
      params: { position: { line, column: 1 }, text: 'X' }
    });
    const run = call('execute_sequence', { operations: [insert(1), insert(99)], atomic: true });
    const message = await run.then(() => '').catch((e: Error) => e.message);
    const rev = tiptapClient.getRevision('d');
    expect(message).toContain(`\n[rolled back; text unchanged; rev ${rev}]`);
    expect(message).not.toContain('Δlines');
  });
});
