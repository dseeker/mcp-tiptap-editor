import { describe, test, expect } from 'bun:test';
import { OPERATIONS, operationTools } from '../tools/registry';
import { toolRegistry } from '../tools/index';

describe('operation registry', () => {
  test('lists every registered tool except execute_sequence', () => {
    const names = Object.keys(toolRegistry).filter((name) => name !== 'execute_sequence');
    expect(Object.keys(operationTools).sort()).toEqual(names.sort());
    expect(Object.keys(OPERATIONS).sort()).toEqual(names.sort());
    for (const [name, tool] of Object.entries(operationTools)) expect(tool.name).toBe(name);
  });

  test('has exactly the operations of each tool schema', () => {
    for (const [name, tool] of Object.entries(operationTools)) {
      const options: string[] = tool.inputSchema.shape.operation.options;
      expect(Object.keys(OPERATIONS[name]).sort(), name).toEqual([...options].sort());
    }
  });

  test('names as coordinates only params the tool schema has', () => {
    for (const [name, tool] of Object.entries(operationTools)) {
      for (const [operation, { coords }] of Object.entries(OPERATIONS[name])) {
        for (const param of Object.keys(coords ?? {})) {
          expect(tool.inputSchema.shape, `${name}.${operation}`).toHaveProperty(param);
        }
      }
    }
  });
});
