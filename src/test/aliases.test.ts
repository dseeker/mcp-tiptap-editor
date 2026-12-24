import { afterEach, describe, expect, test } from 'bun:test';
import { serverTool, toolRegistry } from '../tools/index';
import { tiptapClient } from '../tiptap/client';

// The calls here are ones that models made and that failed, or their correction.

const ID = 'aliases';
const DOC = [
  '# Handbook',
  '',
  '## Chapter 1',
  '',
  'The algorithm in chapter 1.',
  '',
  '- item a',
  '- [ ] todo 1',
  '',
  '### Details',
  '',
  '```js',
  'const x1 = 1;',
  '```',
  '',
  '## Chapter 10',
  '',
  'Ten.'
].join('\n');

/** As the MCP server calls a tool: the schema first, then the handler */
const call = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const { schema, execute } = serverTool(tool, toolRegistry[tool]);
  const parsed = await schema['~standard'].validate({ documentId: ID, ...args });
  const { value } = parsed as { value: Record<string, unknown> };
  const result = (await execute(value)) as { content: Array<{ text: string }> };
  return result.content.map((c) => c.text).join('\n');
};

const step = (tool: string, operation: string, params: Record<string, unknown> = {}) =>
  call('execute_sequence', { operations: [{ tool, operation, params }] });

const lines = () => (tiptapClient.getContent(ID, 'text') as string).split('\n');
const setup = () => tiptapClient.createDocument(ID, DOC);

afterEach(() => tiptapClient.cleanup());

describe('a guessed name with one meaning is taken as it', () => {
  test.each(['edit', 'structure', 'list'])('list_toggle_task under %s', async (tool) => {
    setup();
    const said = await step(tool, 'list_toggle_task', { text: 'todo 1' });
    expect(said).toContain('data.list_toggle_task');
    expect(lines()).toContain('- [x] todo 1');
  });

  test.each(['document', 'search'])('outline under %s', async (tool) => {
    setup();
    expect(await step(tool, 'outline')).toContain('Chapter 10');
  });

  test('item text where the item number goes', async () => {
    setup();
    await step('data', 'list_toggle_task', { item: 'todo 1' });
    expect(lines()).toContain('- [x] todo 1');
  });

  test('item text where the item number goes, on a direct call', async () => {
    setup();
    await call('data', { operation: 'list_toggle_task', item: 'todo 1' });
    expect(lines()).toContain('- [x] todo 1');
  });

  test('a task named by its line', async () => {
    setup();
    await step('data', 'list_toggle_task', { line: 8 });
    expect(lines()[7]).toBe('- [x] todo 1');
    await expect(step('data', 'list_toggle_task', { line: 5 })).rejects.toThrow(
      'no list at line 5'
    );
  });

  test.each([
    ['find', { find: 'algorithm' }],
    ['find', { pattern: 'algorithm' }],
    ['find', { query: 'algorithm' }],
    ['text', { find: 'algorithm' }]
  ])('search %s %p', async (operation, params) => {
    setup();
    expect(await step('search', operation, params)).toContain('1 match');
  });

  test('a copy of named lines called copy_block', async () => {
    setup();
    tiptapClient.createDocument('aliases-target', '');
    const said = await call('clipboard', {
      operation: 'copy_block',
      startLine: 16,
      endLine: 18,
      toDocumentId: 'aliases-target',
      at: 'end'
    });
    expect(said).toContain('Copied L16-18');
    expect(tiptapClient.getContent('aliases-target', 'text')).toContain('## Chapter 10');
  });

  test('params nested in a direct call, also as a string', async () => {
    setup();
    expect(await call('navigate', { operation: 'outline', params: '{}' })).toContain('Chapter 10');
    const said = await call('search', { operation: 'find', params: '{"find":"todo 1"}' });
    expect(said).toContain('1 match');
  });
});

describe('a name with more than one meaning is refused with the call to make', () => {
  test('search find with text could be either search', async () => {
    setup();
    await expect(step('search', 'find', { text: 'Chapter 1' })).rejects.toThrow(
      'find_text {searchText}, for headings find_heading {text}'
    );
    await expect(call('search', { operation: 'find', text: 'x' })).rejects.toThrow(
      'find_text {searchText}'
    );
  });

  test('an operation that two tools have is not moved to one', async () => {
    setup();
    await expect(step('edit', 'delete', { path: 'Chapter 1' })).rejects.toThrow(
      'Unknown operation: delete'
    );
    expect(lines()).toContain('## Chapter 1');
  });

  test('a direct call to the wrong tool names the right one', async () => {
    setup();
    await expect(call('edit', { operation: 'list_toggle_task', text: 'x' })).rejects.toThrow(
      'call data with operation "list_toggle_task"'
    );
  });

  test('two spellings that differ are not merged', async () => {
    setup();
    const params = { find: 'algorithm', searchText: 'item' };
    await expect(step('search', 'find_text', params)).rejects.toThrow('does not use: find');
    await expect(step('search', 'find_text', { text: 'x' })).rejects.toThrow(
      'send text as searchText'
    );
    const scoped = { searchText: 'x', within: 'Chapter 1' };
    await expect(step('search', 'find_text', scoped)).rejects.toThrow('drop within');
  });

  test('a param the operation always implies is refused with the fix', async () => {
    setup();
    const params = { find: 'Ten.', with: '10.', caseSensitive: true };
    await expect(step('edit', 'replace_unique', params)).rejects.toThrow(
      'it always matches case: drop caseSensitive'
    );
  });
});

describe('a replace that cannot go ahead says how to make it', () => {
  test('every match has its occurrence, and matches on one line are marked', async () => {
    tiptapClient.createDocument(ID, 'a 7\nb 7\nc 7\nd 7\ne 7\nconst x7 = 7;');
    const error = step('edit', 'replace_unique', { find: '7', with: '70' });
    await expect(error).rejects.toThrow('occurrence 6: const x«7» = 7;');
    await expect(error).rejects.toThrow('occurrence 7: const x7 = «7»;');
    await step('edit', 'replace_unique', { find: '7', with: '70', occurrence: 7 });
    expect(lines()[5]).toBe('const x7 = 70;');
  });

  test.each([
    ['insert_after', 'Chapter 1'],
    ['insert_after', '## Chapter 1'],
    ['insert_before', '## Chapter 1']
  ])('%s the heading line that within names: %s', async (operation, find) => {
    setup();
    await step('edit', operation, { find, text: '\nReviewed.\n', within: 'Chapter 1' });
    expect(lines()).toContain('Reviewed.');
    expect(lines()).toContain('## Chapter 1');
    expect(lines()).toContain('## Chapter 10');
  });

  test('other edits of the heading line are told that within leaves it out', async () => {
    setup();
    const params = { find: 'Chapter 1', with: 'One', within: 'Chapter 10' };
    await expect(step('edit', 'replace_unique', params)).rejects.toThrow('no match');
    await expect(
      step('edit', 'replace_unique', { ...params, within: 'Chapter 1' })
    ).rejects.toThrow('heading line L3: drop within');
    await expect(
      step('edit', 'insert_before', { find: 'Chapter 1', text: 'x', within: 'Chapter 1' })
    ).rejects.toThrow('drop within');
  });

  test('a path that names a block inside a section', async () => {
    setup();
    const params = { find: '1', with: '2', within: 'Chapter 1 > code' };
    await expect(step('edit', 'replace_unique', params)).rejects.toThrow('use "Chapter 1"');
  });

  test('a stale bulk token names the one call that redoes it', async () => {
    setup();
    const preview = await call('edit', {
      operation: 'bulk',
      pattern: 'algorithm',
      replacement: 'heuristic',
      within: 'Chapter 1'
    });
    const token = preview.split('token: ')[1].split('\n')[0];
    await call('edit', { operation: 'replace_unique', find: 'Ten.', with: '10.' });
    await expect(call('edit', { operation: 'bulk_commit', token })).rejects.toThrow(
      'on every match as the text is now: edit bulk {"pattern":"algorithm","replacement":"heuristic","within":"Chapter 1","dryRun":false}'
    );
  });
});

describe('a guess never widens what a call changes', () => {
  test.each(['2.', 'last', 'the second one', 'line 5', '3rd item', 'item 2 of 3'])(
    'a position is not taken as item text: %s',
    async (item) => {
      const doc = '- [ ] release 2.0 line 5\n- [ ] one more elastic second\n- [ ] 3rd item 2 of 3';
      tiptapClient.createDocument(ID, doc);
      await expect(step('data', 'list_toggle_task', { item })).rejects.toThrow('item');
      expect(lines().join('\n')).toBe(doc);
    }
  );

  test.each(['section', 'edit'])('set_content under %s is not moved', async (tool) => {
    setup();
    const error = step(tool, 'set_content', { content: 'New body.' });
    await expect(error).rejects.toThrow('section replace_body');
    await expect(call(tool, { operation: 'set_content', content: 'x' })).rejects.toThrow(
      'replaces the whole document'
    );
    expect(lines().join('\n')).toBe(DOC);
  });

  test('delete under another tool says what each delete removes', async () => {
    setup();
    await expect(call('edit', { operation: 'delete', path: 'Chapter 1' })).rejects.toThrow(
      'document delete closes the whole document'
    );
  });

  test('replace_all with a scope says how to keep the scope', async () => {
    setup();
    const params = { searchText: 'a', replaceText: 'b', path: 'Chapter 1' };
    await expect(step('section', 'replace_all', params)).rejects.toThrow('edit bulk with within');
    expect(lines().join('\n')).toBe(DOC);
  });

  test('a path below a heading offers its parent for within only', async () => {
    setup();
    const error = step('section', 'delete', { path: 'Chapter 1 > code' });
    await expect(error).rejects.toThrow('for within use "Chapter 1"');
    await expect(error).rejects.toThrow('Nearest headings:');
    expect(lines().join('\n')).toBe(DOC);
  });
});

describe('an insert at the heading line that within names', () => {
  test.each([
    ['insert_after', '## Chapter 1', 'Reviewed.', 'start text with a line break'],
    ['insert_after', 'Chapter 1', ' (draft)', 'start text with a line break'],
    ['insert_before', '## Chapter 1', 'Reviewed.', 'end text with a line break']
  ])('%s %s is refused if the text would join the heading', async (operation, find, text, hint) => {
    setup();
    const params = { find, text, within: 'Chapter 1' };
    await expect(step('edit', operation, params)).rejects.toThrow(hint);
    expect(lines().join('\n')).toBe(DOC);
  });

  test('after a setext title it would split the underline off', async () => {
    const doc = 'Title\n=====\n\nBody.';
    tiptapClient.createDocument(ID, doc);
    const params = { find: 'Title', text: '\nNote.', within: 'Title' };
    await expect(step('edit', 'insert_after', params)).rejects.toThrow('insert_lines {line: 3}');
    expect(lines().join('\n')).toBe(doc);
  });
});
