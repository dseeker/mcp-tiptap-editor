import { UserError } from 'fastmcp';

/** Required params per operation. Operations not listed need only `documentId`. */
export type RequiredParams = Record<string, readonly string[]>;

/**
 * Fail fast with a clear message when an operation is missing required params.
 * Compensates for the flat schema, where every param is optional.
 */
export function requireParams(
  tool: string,
  args: Record<string, unknown>,
  table: RequiredParams
): void {
  const operation = String(args.operation);
  const missing = (table[operation] ?? []).filter((name) => args[name] == null);
  if (missing.length > 0) {
    throw new UserError(`${tool}.${operation} requires: ${missing.join(', ')}`);
  }
}
