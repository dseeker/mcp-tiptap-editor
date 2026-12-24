import { afterEach, describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ElicitRequestSchema,
  ListRootsRequestSchema,
  type ElicitResult
} from '@modelcontextprotocol/sdk/types.js';

const ROOT = resolve(import.meta.dir, '../..');
const DOC = 'elicit-doc';
const TIMEOUT = 30000;

type Answer = () => ElicitResult | Promise<ElicitResult>;
type Options = { env?: Record<string, string>; rootsDelayMs?: number };
type Reply = { isError: boolean; text: string };

let client: Client;
let prompts: string[];

async function connect(answer?: Answer, { env = {}, rootsDelayMs }: Options = {}): Promise<void> {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)
  );
  prompts = [];
  client = new Client(
    { name: 'elicitation-test', version: '1.0.0' },
    {
      capabilities: {
        ...(answer && { elicitation: {} }),
        ...(rootsDelayMs && { roots: { listChanged: true } })
      }
    }
  );
  if (answer) {
    client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
      prompts.push(params.message);
      return answer();
    });
  }
  if (rootsDelayMs) {
    client.setRequestHandler(ListRootsRequestSchema, async () => {
      await new Promise((done) => setTimeout(done, rootsDelayMs));
      return { roots: [] };
    });
  }
  await client.connect(
    new StdioClientTransport({
      command: 'bun',
      args: ['run', 'src/index.ts'],
      cwd: ROOT,
      env: { ...inherited, ...env }
    })
  );
}

async function call(name: string, args: Record<string, unknown>): Promise<Reply> {
  const result = await client.callTool({ name, arguments: { documentId: DOC, ...args } });
  const text = (result.content as Array<{ text: string }>)[0].text;
  return { isError: result.isError === true, text };
}

/** Document of `total` lines whose first `matching` lines contain `perLine` matches each */
function content(total: number, matching: number, perLine = 1): string {
  return Array.from({ length: total }, (_, i) =>
    i < matching ? Array(perLine).fill('foo').join(' ') : 'plain'
  ).join('\n');
}

const LARGE = content(40, 12);
const LARGE_REPLACED = LARGE.replaceAll('foo', 'bar');
const QUESTION = `Replace 12 matches in ${DOC}?`;
const notConfirmed = (call: string) => ({
  isError: true,
  text: `Error in ${call}: commit not confirmed`
});
const BULK = { operation: 'bulk', pattern: 'foo', replacement: 'bar' };
const INSERT = { operation: 'insert_lines', line: 1, lines: ['new'] };

const accept: Answer = () => ({ action: 'accept', content: { confirm: true } });
const decline: Answer = () => ({ action: 'decline' });

const create = (text: string) => call('document', { operation: 'create', content: text });
const commit = (token: string, extra = {}) =>
  call('edit', { operation: 'bulk_commit', token, ...extra });
const docText = async () => (await call('document', { operation: 'get_content' })).text;
const readAtRev = (rev: number) =>
  call('edit', { operation: 'get_lines', startLine: 1, endLine: 1, expect: { rev } });

async function preview(text: string, replacement = 'bar'): Promise<string> {
  await create(text);
  const { text: out } = await call('edit', { ...BULK, replacement });
  return out.match(/token: (\w+)/)![1];
}

/** Runs `action` and asserts that it left the full text and the revision as they were */
async function expectUntouched(action: () => Promise<Reply>): Promise<Reply> {
  const before = await docText();
  const rev = Number((await readAtRev(-1)).text.match(/at rev (\d+)/)![1]);
  const result = await action();
  expect(await docText()).toBe(before);
  expect((await readAtRev(rev)).isError).toBe(false);
  return result;
}

async function expectReplaced(original: string, before: string): Promise<void> {
  expect(before).toContain(original);
  expect(await docText()).toBe(before.replaceAll('foo', 'bar'));
}

const steps = (...operations: Array<Record<string, unknown>>) =>
  operations.map(({ operation, ...params }) => ({ tool: 'edit', operation, params }));

/** `test` with the longer timeout that a server start needs */
const serverTest = (name: string, run: () => Promise<void>) => test(name, run, TIMEOUT);

afterEach(async () => {
  await client?.close();
});

describe('bulk_commit elicitation', () => {
  serverTest('accept applies the commit', async () => {
    await connect(accept);
    const token = await preview(LARGE);
    const before = await docText();
    const result = await commit(token);
    expect(prompts).toEqual([QUESTION]);
    expect(result.isError).toBe(false);
    expect(result.text).toContain('replaced 12 in 12 lines');
    expect(result.text).toContain('lines 1-12');
    await expectReplaced(LARGE, before);
  });

  const failures: Array<[string, Answer]> = [
    ['decline', decline],
    ['cancel', () => ({ action: 'cancel' })],
    ['confirm=false', () => ({ action: 'accept', content: { confirm: false } })],
    ['confirm="false"', () => ({ action: 'accept', content: { confirm: 'false' } })],
    ['accept with empty content', () => ({ action: 'accept', content: {} })],
    ['accept without content', () => ({ action: 'accept' })],
    ['unknown action', () => ({ action: 'maybe' }) as unknown as ElicitResult],
    [
      'client error',
      () => {
        throw new Error('no UI available');
      }
    ]
  ];
  test.each(failures)(
    '%s applies nothing and spends the token',
    async (_name, answer) => {
      await connect(answer);
      const token = await preview(LARGE);
      expect(await expectUntouched(() => commit(token))).toEqual(notConfirmed('edit.bulk_commit'));
      expect((await expectUntouched(() => commit(token))).text).toContain(
        'unknown or expired token'
      );
      expect(prompts).toEqual([QUESTION]);
    },
    TIMEOUT
  );

  serverTest('no answer in time applies nothing and spends the token', async () => {
    await connect(() => new Promise<ElicitResult>(() => {}), {
      env: { TIPTAP_ELICIT_TIMEOUT_MS: '300' }
    });
    const token = await preview(LARGE);
    const start = Date.now();
    expect(await expectUntouched(() => commit(token))).toEqual(notConfirmed('edit.bulk_commit'));
    expect(Date.now() - start).toBeGreaterThanOrEqual(290);
    expect((await commit(token)).text).toContain('unknown or expired token');
    expect(prompts).toHaveLength(1);
  });

  serverTest('waits for a session delayed by a slow roots/list answer', async () => {
    await connect(decline, { rootsDelayMs: 2000 });
    const token = await preview(LARGE);
    expect(await expectUntouched(() => commit(token))).toEqual(notConfirmed('edit.bulk_commit'));
    expect(prompts).toHaveLength(1);
  });

  serverTest('client without the capability proceeds unprompted', async () => {
    await connect();
    const token = await preview(LARGE);
    const before = await docText();
    const result = await commit(token);
    expect(result.isError).toBe(false);
    expect(result.text).toStartWith('replaced 12 in 12 lines\nL1: bar\nL2: bar\nL12: bar\n[rev ');
    await expectReplaced(LARGE, before);
  });

  serverTest('prompts from 50 changes, or from 10 on 25% of the line count', async () => {
    await connect(accept);
    const cases: Array<[string, string, number]> = [
      ['1 match in a tiny doc', content(2, 1), 0],
      ['9 matches, dense', content(9, 9), 0],
      ['10 matches at 25%', content(40, 10), 1],
      ['12 matches in 40 lines', LARGE, 1],
      ['10 matches below 25%', content(41, 10), 0],
      ['49 matches, sparse', content(400, 49), 0],
      ['50 matches, sparse', content(400, 50), 1]
    ];
    const asked: Array<[string, number]> = [];
    for (const [name, text] of cases) {
      prompts = [];
      expect((await commit(await preview(text))).isError).toBe(false);
      asked.push([name, prompts.length]);
      await call('document', { operation: 'delete' });
    }
    expect(asked).toEqual(cases.map(([name, , count]) => [name, count]));
  });

  serverTest('matches replaced by the same text do not count', async () => {
    await connect(decline);
    const token = await preview(content(60, 60), 'foo');
    const before = await docText();
    expect((await commit(token)).isError).toBe(false);
    expect(await docText()).toBe(before);
    expect(prompts).toHaveLength(0);
  });

  serverTest('an edit made while the user decides voids the answer', async () => {
    await connect(async () => {
      await call('edit', INSERT);
      return accept();
    });
    const token = await preview(LARGE);
    const before = await docText();
    const result = await commit(token);
    expect(result).toEqual({
      isError: true,
      text: 'Error in edit.bulk_commit: document changed while waiting for confirmation'
    });
    expect(await docText()).toBe(before.replace(LARGE, `new\n${LARGE}`));
    expect((await commit(token)).text).toContain('unknown or expired token');
  });

  serverTest('a commit that would be refused does not prompt', async () => {
    await connect(accept);
    const token = await preview(LARGE);
    expect((await commit('nope')).text).toContain('unknown or expired token');
    expect((await commit(token, { expect: { rev: 999 } })).text).toContain('expect failed');
    await call('edit', INSERT);
    expect((await commit(token)).text).toContain('document changed since preview');
    expect(prompts).toHaveLength(0);
  });
});

describe('bulk dryRun:false elicitation', () => {
  serverTest('asks like bulk_commit', async () => {
    let answer = decline;
    await connect(() => answer());
    await create(LARGE);
    const direct = () => call('edit', { ...BULK, dryRun: false });
    expect(await expectUntouched(direct)).toEqual(notConfirmed('edit.bulk'));
    answer = accept;
    const before = await docText();
    expect((await direct()).text).toContain('replaced 12 in 12 lines');
    await expectReplaced(LARGE, before);
    expect(prompts).toEqual([QUESTION, QUESTION]);
  });

  serverTest('a dry run or an invalid call does not prompt', async () => {
    await connect(accept);
    await create(LARGE);
    expect((await call('edit', BULK)).text).toContain('dry run');
    const invalid = await call('edit', { operation: 'bulk', pattern: 'foo', dryRun: false });
    expect(invalid.text).toBe('Error in edit.bulk: requires: replacement');
    const missing = await call('edit', { ...BULK, dryRun: false, within: 'Nowhere' });
    expect(missing.text).toStartWith('Error in edit.bulk: ');
    expect(prompts).toHaveLength(0);
  });
});

describe('execute_sequence elicitation', () => {
  const sequence = (operations: unknown[], extra = {}) =>
    call('execute_sequence', { operations, ...extra });

  serverTest('a refusal runs no step, not even the edits before the bulk', async () => {
    await connect(decline);
    await create(LARGE);
    const run = () => sequence(steps(INSERT, { ...BULK, dryRun: false }));
    expect(await expectUntouched(run)).toEqual(notConfirmed('execute_sequence'));
    expect(prompts).toEqual([QUESTION]);
  });

  serverTest('mapped sequence with a large bulk_commit prompts once', async () => {
    await connect(accept);
    const token = await preview(LARGE);
    const before = await docText();
    const result = await sequence(steps({ operation: 'bulk_commit', token }, INSERT), {
      mode: 'mapped'
    });
    expect(result.isError).toBe(false);
    expect(prompts).toEqual([QUESTION]);
    expect(await docText()).toBe(before.replace(LARGE, `new\n${LARGE_REPLACED}`));
  });

  serverTest('several large bulks are asked in one prompt', async () => {
    await connect(decline);
    await create(LARGE);
    const plain = { operation: 'bulk', pattern: 'plain', replacement: 'x', dryRun: false };
    const run = () => sequence(steps({ ...BULK, dryRun: false }, plain));
    expect(await expectUntouched(run)).toEqual(notConfirmed('execute_sequence'));
    expect(prompts).toEqual([`${QUESTION}\nReplace 28 matches in ${DOC}?`]);
  });

  serverTest('an edit made while the user decides runs no step', async () => {
    await connect(async () => {
      await call('edit', INSERT);
      return accept();
    });
    const token = await preview(LARGE);
    const before = await docText();
    const result = await sequence(steps({ operation: 'bulk_commit', token }, INSERT));
    expect(result.text).toBe(
      'Error in execute_sequence: document changed while waiting for confirmation'
    );
    expect(await docText()).toBe(before.replace(LARGE, `new\n${LARGE}`));
  });

  serverTest('an edit before bulk_commit is rejected without a prompt', async () => {
    await connect(accept);
    const token = await preview(LARGE);
    const commitStep = { operation: 'bulk_commit', token };
    const run = () => sequence(steps(INSERT, commitStep));
    const result = await expectUntouched(run);
    expect(result.isError).toBe(true);
    expect(result.text).toStartWith('Error in execute_sequence: step 2: bulk_commit cannot follow');
    expect(prompts).toHaveLength(0);

    const readFirst = steps({ operation: 'get_lines', startLine: 1, endLine: 1 }, commitStep);
    expect((await sequence(readFirst)).isError).toBe(false);
    expect(prompts).toHaveLength(1);
  });
});
