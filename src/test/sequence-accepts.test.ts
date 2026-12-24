import { afterEach, describe, expect, test } from 'bun:test';
import { sequenceTool } from '../tools/sequence';
import { tiptapClient } from '../tiptap/client';

const ID = 'sequence-accepts';
const run = (step: Record<string, unknown>) => {
  tiptapClient.createDocument(ID, 'a\nb');
  return sequenceTool.handler({ documentId: ID, operations: [step] } as never);
};

afterEach(() => tiptapClient.cleanup());

describe('a failing step names the params it takes', () => {
  test('for a missing required param', async () => {
    const step = { tool: 'edit', operation: 'replace_unique', params: { find: 'a' } };
    await expect(run(step)).rejects.toThrow('(accepts: find, with, occurrence, within)');
  });

  test('for a param of the wrong type', async () => {
    const step = {
      tool: 'edit',
      operation: 'delete_lines',
      params: { startLine: 'x', endLine: 1 }
    };
    await expect(run(step)).rejects.toThrow('(accepts: startLine, endLine)');
  });
});
