import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sectionTool } from '../tools/section';
import { editTool } from '../tools/edit';
import { documentTool } from '../tools/document';
import { tiptapClient } from '../tiptap/client';

const ID = 'resolver-doc';
const DOC = [
  '# Guide', // 1
  '## Setup',
  'first mark',
  '## Use <T>', // 4
  'generic mark',
  '# API',
  '## Setup', // 7
  'second mark'
].join('\n');

type Tool = { handler: (args: never) => Promise<unknown> };
const call = async (tool: Tool, args: Record<string, unknown>) =>
  JSON.stringify(await tool.handler({ documentId: ID, ...args } as never));

// each way of naming a section, answering with something that shows which one it found
const ways: Array<[string, (heading: string) => Promise<string>]> = [
  ['path', (path) => call(sectionTool, { operation: 'get', path })],
  [
    'within',
    (within) =>
      call(editTool, {
        operation: 'replace_unique',
        find: 'mark',
        with: 'mark!',
        within
      }).then(() => String(tiptapClient.getContent(ID, 'text')).match(/(\w+) mark!/)![1])
  ],
  ['heading', (heading) => call(documentTool, { operation: 'read', heading })]
];

const found: Array<[string, string]> = [
  ['Guide > Setup', 'first'],
  ['api > setup', 'second'],
  ['Setup#2', 'second'],
  ['## Use <T>', 'generic'],
  ['Use <T>', 'generic'],
  ['Guide > Use <T>', 'generic'],
  ['# API > ## Setup', 'second']
];

beforeEach(() => tiptapClient.createDocument(ID, DOC));
afterEach(() => tiptapClient.cleanup());

describe.each(ways)('heading resolver via %s', (_, find) => {
  test.each(found)('%s', async (heading, word) => {
    expect(await find(heading)).toContain(word);
  });

  test('ambiguity lists lines', async () => {
    await expect(find('Setup')).rejects.toThrow(/2 headings match[\s\S]*L2 Setup[\s\S]*L7 Setup/);
  });

  test('a wrong level is not found', async () => {
    await expect(find('### API')).rejects.toThrow('heading not found');
  });
});

describe("read with a title that itself holds '>'", () => {
  const text = '# A\n## B\nchain\n# A > B\nliteral';
  const read = async (heading: string) => {
    const out = await documentTool.handler({
      documentId: 'literal-title',
      operation: 'read',
      heading
    } as never);
    return (out as { content: Array<{ text: string }> }).content[0].text;
  };
  beforeEach(() => tiptapClient.createDocument('literal-title', text));
  afterEach(() => tiptapClient.deleteDocument('literal-title'));

  test('reports both the chain and the title, and #n picks one', async () => {
    await expect(read('A > B')).rejects.toThrow('lines 2, 4');
    expect(await read('A > B#1')).toContain('chain');
    expect(await read('A > B#2')).toContain('literal');
  });
});
