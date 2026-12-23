/** No parameter is dropped silently: every one an operation does not read is refused by name. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { toolRegistry } from '../../tools/index.js';
import type { ParamTable } from '../../tools/validate.js';
import { attempt, workspace } from './harness.js';

const SOURCE = '# Intro\nalpha\n\n| k |\n|---|\n| 1 |\n\n- [ ] task\n';
/** A value of the right type for every parameter of every tool */
const SAMPLE: Record<string, unknown> = {
  position: { line: 1, column: 1 },
  range: { from: { line: 1, column: 1 }, to: { line: 1, column: 2 } },
  operations: [],
  values: ['v'],
  levels: [1],
  fromDocumentIds: ['other'],
  format: 'bold',
  listType: 'bullet',
  rangeLevel: 'word',
  mode: 'mapped'
};
/** Read by the wrapper, or deliberately harmless */
const COMMON = ['documentId', 'operation', 'expect'];

let ws: ReturnType<typeof workspace>;
beforeAll(() => {
  ws = workspace();
  ws.write('a.md', SOURCE);
});
afterAll(() => ws.remove());

function sample(schema: z.ZodTypeAny): unknown {
  let type = schema;
  while (type instanceof z.ZodOptional) type = type.unwrap();
  if (type instanceof z.ZodNumber) return 1;
  if (type instanceof z.ZodBoolean) return true;
  if (type instanceof z.ZodEnum) return type.options[0];
  return 'x';
}

const grouped = Object.values(toolRegistry).filter((t) => t.name !== 'execute_sequence');

type Case = { tool: string; operation: string; name: string; value: unknown };

function casesOf(definition: (typeof grouped)[number]): Case[] {
  const { shape } = definition.inputSchema as z.AnyZodObject;
  const { required, optional } = (definition as unknown as { params: ParamTable }).params;
  const operations: string[] = shape.operation.options;
  const names = [...Object.keys(shape), 'witin'];
  return operations.flatMap((operation) => {
    const own = [...(required[operation] ?? []), ...(optional[operation] ?? []), ...COMMON];
    return names
      .filter((name) => !own.includes(name))
      .map((name) => ({
        tool: definition.name,
        operation,
        name,
        value: SAMPLE[name] ?? (shape[name] ? sample(shape[name]) : 'x')
      }));
  });
}

describe('property: parameters', () => {
  test.each(grouped.map((t) => [t.name, casesOf(t)] as const))(
    '%s refuses every parameter an operation does not read, directly and as a sequence step',
    async (_, cases) => {
      for (const { tool, operation, name, value } of cases) {
        // find_heading takes searchText as an alias of text
        const documentId = ws.id('a.md');
        const direct = await attempt(tool, { documentId, operation, [name]: value });
        const step = { tool, operation, params: { [name]: value } };
        const inStep = await attempt('execute_sequence', { documentId, operations: [step] });
        for (const result of [direct, inStep]) {
          expect(result.ok, `${tool}.${operation} ${name}`).toBe(false);
          expect(result.out, `${tool}.${operation} ${name}`).toContain(name);
        }
        expect(ws.read('a.md')).toBe(SOURCE);
      }
    },
    60_000
  );

  test.each([
    [
      'a position',
      'edit',
      { operation: 'insert_text', text: 'x', position: { line: 1, column: 1, col: 2 } }
    ],
    [
      'a range',
      'edit',
      {
        operation: 'delete_range',
        range: { from: { line: 1, column: 1 }, to: { line: 1, column: 2 }, end: 3 }
      }
    ]
  ])('an unknown key inside %s is refused', async (_, tool, args) => {
    const result = await attempt(tool, { ...args, documentId: ws.id('a.md') });
    expect(result.ok).toBe(false);
    expect(ws.read('a.md')).toBe(SOURCE);
  });
});
