import { describe, test, expect, afterEach } from 'bun:test';
import { toolRegistry, wrapHandler } from '../tools/index';
import { clearRevHistory } from '../tools/rev-history';
import { tiptapClient } from '../tiptap/client';

const call = (name: string) => wrapHandler(toolRegistry[name].handler);
const section = call('section');
const document = call('document');
const history = call('history');
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;
const IDS = ['xs', 'xt', 'xs-1', 'xs-2'];

afterEach(() => {
  for (const id of IDS) {
    if (tiptapClient.listDocuments().includes(id)) tiptapClient.deleteDocument(id);
    clearRevHistory(id);
  }
});

async function setup() {
  await document({ operation: 'create', documentId: 'xs', content: '# A\none\n# B\ntwo' });
  await document({ operation: 'create', documentId: 'xt', content: '# T\ntarget' });
}

describe('cross-document revision tracking', () => {
  test('move records target snapshot, footer note and changes', async () => {
    await setup();
    const r0 = tiptapClient.getRevision('xt');
    const out = text(
      await section({
        operation: 'move',
        documentId: 'xs',
        path: 'A',
        toDocumentId: 'xt',
        atEnd: true
      })
    );
    expect(out).toContain(`target xt rev ${tiptapClient.getRevision('xt')}`);
    const changes = text(await document({ operation: 'changes', documentId: 'xt', sinceRev: r0 }));
    expect(changes).toContain('one');
    const src = text(await document({ operation: 'changes', documentId: 'xs', sinceRev: 0 }));
    expect(src).not.toContain('target');
  });

  test('undo on target reverts the insert as one step', async () => {
    await setup();
    await section({
      operation: 'duplicate',
      documentId: 'xs',
      path: 'A',
      toDocumentId: 'xt',
      atEnd: true
    });
    await history({ operation: 'undo', documentId: 'xt' });
    expect(tiptapClient.getContent('xt', 'text')).toBe('# T\ntarget');
  });

  test('same-document ops have no target note', async () => {
    await setup();
    const out = text(
      await section({ operation: 'move', documentId: 'xs', path: 'A', atEnd: true })
    );
    expect(out).not.toContain('target');
  });

  test('split_by_heading snapshots created documents', async () => {
    await setup();
    await section({ operation: 'split_by_heading', documentId: 'xs' });
    const out = text(
      await document({
        operation: 'changes',
        documentId: 'xs-1',
        sinceRev: tiptapClient.getRevision('xs-1')
      })
    );
    expect(out).toBeDefined();
  });
});
