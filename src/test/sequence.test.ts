/**
 * Tests for execute_sequence tool
 */

import { describe, test, expect, afterEach } from 'bun:test';
import { sequenceTool } from '../tools/sequence';
import { tiptapClient } from '../tiptap/client';

describe('Execute Sequence Tool', () => {
  const testDocId = 'test-sequence-doc';

  afterEach(() => {
    tiptapClient.cleanup();
  });

  test('a step may name its tool as the client shows it', async () => {
    tiptapClient.createDocument(testDocId, '# A\nteh end');
    const step = (tool: string, operation: string, params: object) => ({ tool, operation, params });
    await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        step('mcp__text-refs__section', 'rename', { path: 'A', newTitle: 'B' }),
        step('mcp__my__server__edit', 'replace_unique', { find: 'teh', with: 'the' })
      ]
    } as never);
    expect(tiptapClient.getContent(testDocId, 'text').trimEnd()).toBe('# B\nthe end');
  });

  test('the param the cheat sheet shows for toggling a task takes the item text', async () => {
    const param = /list_toggle_task\{(\w+)\}/.exec(sequenceTool.description)![1];
    tiptapClient.createDocument(testDocId, '- [ ] todo 4\n- [ ] todo 5');
    await sequenceTool.handler({
      documentId: testDocId,
      operations: [{ tool: 'data', operation: 'list_toggle_task', params: { [param]: 'todo 5' } }]
    } as never);
    expect(tiptapClient.getContent(testDocId, 'text').trimEnd()).toBe('- [ ] todo 4\n- [x] todo 5');
  });

  test('a large bulk step asks for confirmation under either name', () => {
    tiptapClient.createDocument(testDocId, 'cat\n'.repeat(2000));
    const ask = (tool: string) =>
      sequenceTool.confirmation({
        documentId: testDocId,
        operations: [
          { tool, operation: 'bulk', params: { pattern: 'cat', replacement: 'dog', dryRun: false } }
        ]
      } as never)?.question;
    expect(ask('edit')).toBeTruthy();
    expect(ask('mcp__tiptap__edit')).toBe(ask('edit')!);
  });

  test('should execute multiple edit operations in sequence', async () => {
    // Create test document
    tiptapClient.createDocument(testDocId, 'Hello world\nThis is a test\nEnd of document');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        {
          tool: 'edit',
          operation: 'insert_text',
          params: {
            text: 'NEW LINE\n',
            position: { line: 1, column: 1 }
          }
        },
        {
          tool: 'edit',
          operation: 'replace_range',
          params: {
            range: {
              from: { line: 4, column: 1 },
              to: { line: 4, column: 4 }
            },
            text: 'The end'
          }
        }
      ]
    });

    expect(result.content[0].text).toContain('Executed 2 operation(s) successfully');

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).toContain('NEW LINE');
    expect(content).toBe('NEW LINE\nHello world\nThis is a test\nThe end of document');
  });

  test('should execute clipboard operations in sequence (cut and paste)', async () => {
    tiptapClient.createDocument(testDocId, 'Line 1\nLine 2\nLine 3');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        {
          tool: 'clipboard',
          operation: 'cut_text',
          params: {
            range: {
              from: { line: 2, column: 1 },
              to: { line: 2, column: 7 }
            }
          }
        },
        {
          tool: 'clipboard',
          operation: 'paste_text',
          params: {
            position: { line: 1, column: 1 }
          }
        }
      ]
    });

    expect(result.content[0].text).toContain('Executed 2 operation(s) successfully');

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).toContain('Line 2');
  });

  test('should execute format operations in sequence', async () => {
    tiptapClient.createDocument(testDocId, 'Line 1  \nLine 2   \n\n\nLine 3');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        {
          tool: 'format',
          operation: 'trim_trailing',
          params: {}
        },
        {
          tool: 'format',
          operation: 'normalize_whitespace',
          params: {}
        },
        {
          tool: 'format',
          operation: 'ensure_newline',
          params: {}
        }
      ]
    });

    expect(result.content[0].text).toContain('Executed 3 operation(s) successfully');

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).not.toContain('  \n');
    expect(content).toMatch(/\n$/); // Ends with newline
  });

  test('should abort on first error and return partial results', async () => {
    tiptapClient.createDocument(testDocId, 'Test content');

    await expect(
      sequenceTool.handler({
        documentId: testDocId,
        operations: [
          {
            tool: 'edit',
            operation: 'insert_text',
            params: {
              text: 'Step 1\n',
              position: { line: 1, column: 1 }
            }
          },
          {
            tool: 'edit',
            operation: 'invalid_operation',
            params: {}
          },
          {
            tool: 'edit',
            operation: 'insert_text',
            params: {
              text: 'Step 3\n',
              position: { line: 1, column: 1 }
            }
          }
        ]
      })
    ).rejects.toThrow(
      /Sequence aborted at step 2[\s\S]*Completed steps:[\s\S]*1\. edit\.insert_text/
    );

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).toContain('Step 1');
    expect(content).not.toContain('Step 3'); // Should not execute
  });

  test('should handle search and edit in sequence', async () => {
    tiptapClient.createDocument(testDocId, 'apple pie\ncherry pie\napple cake');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        {
          tool: 'search',
          operation: 'find_text',
          params: {
            searchText: 'apple',
            caseSensitive: true
          }
        },
        {
          tool: 'edit',
          operation: 'replace_all',
          params: {
            searchText: 'apple',
            replaceText: 'banana',
            caseSensitive: true
          }
        }
      ]
    });

    expect(result.content[0].text).toContain('Executed 2 operation(s) successfully');

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).toContain('banana');
    expect(content).not.toContain('apple');
  });

  test('should handle unknown tool group error', async () => {
    tiptapClient.createDocument(testDocId, 'Test content');

    await expect(
      sequenceTool.handler({
        documentId: testDocId,
        operations: [
          {
            tool: 'nonexistent_tool',
            operation: 'some_operation',
            params: {}
          }
        ]
      })
    ).rejects.toThrow(/Sequence aborted at step 1[\s\S]*Unknown tool group: nonexistent_tool/);
  });

  test('should execute complex multi-tool workflow', async () => {
    tiptapClient.createDocument(testDocId, '# Header\nContent here');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        {
          tool: 'edit',
          operation: 'insert_lines',
          params: {
            line: 2,
            lines: ['Introduction', '']
          }
        },
        {
          tool: 'format',
          operation: 'apply_style',
          params: {
            range: {
              from: { line: 2, column: 1 },
              to: { line: 2, column: 13 }
            },
            format: 'bold'
          }
        },
        {
          tool: 'edit',
          operation: 'insert_lines',
          params: {
            line: 5,
            lines: ['## Subsection', 'More content']
          }
        }
      ]
    });

    expect(result.content[0].text).toContain('Executed 3 operation(s) successfully');

    const content = tiptapClient.getContent(testDocId, 'text');
    expect(content).toContain('Introduction');
    expect(content).toContain('## Subsection');
  });

  test('should handle empty operations array', async () => {
    tiptapClient.createDocument(testDocId, 'Test content');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: []
    });

    expect(result.content[0].text).toContain('Executed 0 operation(s) successfully');
  });

  test('should not abort when a step output contains "Error:"', async () => {
    tiptapClient.createDocument(testDocId, 'Error: just text\nline two');

    const result = await sequenceTool.handler({
      documentId: testDocId,
      operations: [
        { tool: 'edit', operation: 'get_lines', params: { startLine: 1, endLine: 1 } },
        { tool: 'edit', operation: 'get_lines', params: { startLine: 2, endLine: 2 } }
      ]
    });

    expect(result.content[0].text).toContain('Error: just text');
  });
});

describe('execute_sequence schema', () => {
  test('tool is an enum of the grouped tools', () => {
    const tool = sequenceTool.inputSchema.shape.operations.element.shape.tool;
    expect(tool.options).toContain('edit');
    expect(tool.options).toHaveLength(10);
  });

  test('the schema also takes the name the client shows', () => {
    const parsed = sequenceTool.inputSchema.parse({
      documentId: 'd',
      operations: [{ tool: 'mcp__text-refs__edit', operation: 'get_lines' }]
    });
    expect(parsed.operations[0].tool).toBe('edit');
  });
});
