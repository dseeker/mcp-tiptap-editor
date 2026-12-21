import { describe, test, expect, afterEach } from 'bun:test';
import { UserError } from 'fastmcp';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const run = (args: Record<string, unknown>) => documentTool.handler(args);

describe('document create / set_content', () => {
  afterEach(() => tiptapClient.cleanup());

  test('create makes a document with content', async () => {
    await run({ operation: 'create', documentId: 'c1', content: 'Hello' });
    expect(tiptapClient.getContent('c1', 'text')).toBe('Hello');
  });

  test('create fails if id exists', async () => {
    await run({ operation: 'create', documentId: 'c1' });
    await expect(run({ operation: 'create', documentId: 'c1' })).rejects.toThrow(/already exists/);
  });

  test('set_content replaces content (html)', async () => {
    await run({ operation: 'create', documentId: 'c2', content: 'old' });
    await run({
      operation: 'set_content',
      documentId: 'c2',
      content: '<p>new</p>',
      format: 'html'
    });
    expect(tiptapClient.getContent('c2', 'text')).toBe('new');
  });

  test('set_content fails for missing document', async () => {
    await expect(
      run({ operation: 'set_content', documentId: 'nope', content: 'x' })
    ).rejects.toThrow(/not found/);
  });

  test('round trip preserves < & >', async () => {
    const text = 'a < b && c > d';
    await run({ operation: 'create', documentId: 'c3' });
    await run({ operation: 'set_content', documentId: 'c3', content: text });
    expect(tiptapClient.getContent('c3', 'text')).toBe(text);
  });

  test('requireParams errors are UserErrors naming the params', async () => {
    const err = await run({ operation: 'set_content', documentId: 'c4' }).catch((e) => e);
    expect(err).toBeInstanceOf(UserError);
    expect(err.message).toBe('document.set_content requires: content');
    await expect(run({ operation: 'compute_diff' })).rejects.toThrow(
      'document.compute_diff requires: sourceDocId, targetDocId'
    );
  });

  test('list works without documentId', async () => {
    await run({ operation: 'create', documentId: 'c5' });
    const res = (await run({ operation: 'list' })) as { content: Array<{ text: string }> };
    expect(res.content[0].text).toContain('c5');
  });
});

describe('set_content json and checkpoint cleanup', () => {
  test('json content is parsed, not inserted as html', async () => {
    tiptapClient.createDocument('j1', 'old');
    const json = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'from json' }] }]
    });
    await documentTool.handler({
      documentId: 'j1',
      operation: 'set_content',
      content: json,
      format: 'json'
    });
    expect(tiptapClient.getContent('j1', 'text')).toBe('from json');
    await expect(
      documentTool.handler({
        documentId: 'j1',
        operation: 'set_content',
        content: '{bad',
        format: 'json'
      })
    ).rejects.toThrow();
    tiptapClient.cleanup();
  });
});
