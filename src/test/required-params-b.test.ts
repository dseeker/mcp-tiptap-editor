/**
 * requireParams wiring for structure, format, history and execute_sequence
 */

import { describe, test, expect } from 'bun:test';
import { structureTool } from '../tools/structure';
import { formatTool } from '../tools/format';
import { historyTool } from '../tools/history';
import { sequenceTool } from '../tools/sequence';

const MISSING_DOC = 'required-params-b-missing-doc';

const formatCases: Record<string, string[]> = {
  apply_style: ['range', 'format'],
  apply_heading: ['line', 'format'],
  convert_levels: ['fromLevel', 'toLevel'],
  indent: ['startLine', 'endLine'],
  dedent: ['startLine', 'endLine'],
  to_list: ['startLine', 'endLine', 'listType'],
  toggle_list_type: ['startLine', 'endLine'],
  wrap_quote: ['startLine', 'endLine'],
  extract_quote: ['startLine', 'endLine'],
  sort_lines: ['startLine', 'endLine'],
  deduplicate_lines: ['startLine', 'endLine'],
  toggle_comment: ['startLine', 'endLine'],
  uppercase: ['range'],
  lowercase: ['range'],
  titlecase: ['range'],
  camelcase: ['range'],
  snakecase: ['range'],
  kebabcase: ['range'],
  slugify: ['range'],
  reverse: ['range']
};

describe('requireParams: format', () => {
  for (const [operation, params] of Object.entries(formatCases)) {
    test(`${operation} requires ${params.join(', ')}`, async () => {
      const promise = formatTool.handler({ documentId: MISSING_DOC, operation });
      await expect(promise).rejects.toThrow('requires:');
      await expect(promise).rejects.toThrow(`format.${operation} requires: ${params.join(', ')}`);
    });
  }
});

describe('requireParams: structure', () => {
  test('update_toc requires insertLine', async () => {
    await expect(
      structureTool.handler({ documentId: MISSING_DOC, operation: 'update_toc' })
    ).rejects.toThrow('structure.update_toc requires: insertLine');
  });
});

describe('requireParams: execute_sequence', () => {
  test('requires operations', async () => {
    await expect(sequenceTool.handler({ documentId: MISSING_DOC })).rejects.toThrow(
      'requires: operations'
    );
  });
});

describe('requireParams: history', () => {
  test('has no extra requirements; missing document is reported instead', async () => {
    const promise = historyTool.handler({ documentId: MISSING_DOC, operation: 'undo' });
    await expect(promise).rejects.toThrow();
    await expect(promise).rejects.not.toThrow('requires:');
  });
});
