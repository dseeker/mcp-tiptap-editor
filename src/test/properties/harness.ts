/** Runs tool calls the way the server does: schema validation, then the wrapped handler. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { z } from 'zod';
import { tiptapClient } from '../../tiptap/client.js';
import { toolRegistry, wrapHandler } from '../../tools/index.js';

type Result = { content: Array<{ text: string }> };

export async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const definition = toolRegistry[tool];
  const schema = definition.inputSchema as z.AnyZodObject;
  const parsed = schema.passthrough().parse(args);
  const run = wrapHandler(definition.handler, definition.confirmation);
  return ((await run(parsed)) as Result).content.map((c) => c.text).join('\n');
}

export async function attempt(tool: string, args: Record<string, unknown>) {
  try {
    return { ok: true, out: await call(tool, args) };
  } catch (error) {
    return { ok: false, out: (error as Error).message };
  }
}

export function workspace() {
  const dir = mkdtempSync(join(process.cwd(), 'src/test/tmp-prop-'));
  return {
    id: (name: string) => relative(process.cwd(), join(dir, name)),
    write: (name: string, text: string) => writeFileSync(join(dir, name), text),
    read: (name: string) => readFileSync(join(dir, name), 'utf8'),
    exists: (name: string) => Bun.file(join(dir, name)).size > 0,
    remove: () => {
      closeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

export function closeAll(): void {
  tiptapClient.listDocuments().forEach((id) => tiptapClient.deleteDocument(id));
}

/** Fixed seed: a failure reproduces on every machine */
export const SEED = 20261223;
export const runs = (n: number) => ({
  seed: SEED,
  numRuns: Number(process.env.PROPERTY_RUNS) || n
});
