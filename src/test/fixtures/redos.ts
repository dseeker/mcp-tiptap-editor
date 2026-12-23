/** Run under node by search-snippets.test.ts: prints one outcome per catastrophic pattern. */
import { searchTool } from '../../tools/search';
import { tiptapClient } from '../../tiptap/client';

const adversarial: Array<[string, string]> = [
  ['((a+))+$', 'a'.repeat(40) + 'b'],
  ['(a|aa)+$', 'a'.repeat(40) + 'b'],
  ['(a|a)*b', 'a'.repeat(40)],
  ['(\\w|\\d)+$', '1'.repeat(40) + '!']
];

async function outcome([pattern, input]: [string, string], id: number): Promise<string> {
  const documentId = `evil${id}`;
  tiptapClient.createDocument(documentId, input);
  const start = Date.now();
  const args = { operation: 'find_text', documentId, searchText: pattern, regex: true };
  try {
    await searchTool.handler(args as never);
    return 'completed';
  } catch (error) {
    const fast = Date.now() - start < 3000;
    return fast && /timed out/.test(String(error)) ? 'timed out' : String(error);
  }
}

const results: string[] = [];
for (const [index, entry] of adversarial.entries()) results.push(await outcome(entry, index));
process.stdout.write(`\n${JSON.stringify(results)}\n`);
process.exit(0);
