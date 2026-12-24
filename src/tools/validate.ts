import { UserError } from 'fastmcp';

/** Required params per operation. Operations not listed need only `documentId`. */
export type RequiredParams = Record<string, readonly string[]>;

/** What each operation reads; a param that is in neither list is rejected. */
export interface ParamTable {
  required: RequiredParams;
  optional: Record<string, readonly string[]>;
}

/** Valid on every call: the wrapper reads `expect`, and `documentId` is harmless where unused */
const COMMON = ['documentId', 'operation', 'expect'];

const ANCHORED = ['replace_unique', 'insert_before', 'insert_after'].map((op) => `edit.${op}`);

/** How to get the intended call, where the refused param says what was meant */
function correction(call: string, unused: string[]): string {
  if (ANCHORED.includes(call) && unused.includes('caseSensitive')) {
    return '; it always matches case: drop caseSensitive';
  }
  // without this the next try drops the scope and changes the whole document
  if (call === 'edit.replace_all' && (unused.includes('within') || unused.includes('path'))) {
    return '; it replaces in the whole document: for one section use edit bulk with within';
  }
  if (call === 'search.find_text' && unused.includes('text')) return '; send text as searchText';
  if (call === 'search.find_text' && unused.includes('within')) {
    return '; it searches the whole document: drop within';
  }
  return '';
}

/** Names the params the operation would silently ignore, or null */
export function unusedParams(
  tool: string,
  args: Record<string, unknown>,
  { required, optional }: ParamTable
): string | null {
  const operation = String(args.operation);
  const own = [...(required[operation] ?? []), ...(optional[operation] ?? [])];
  const unused = Object.keys(args).filter(
    (name) => args[name] != null && !own.includes(name) && !COMMON.includes(name)
  );
  if (unused.length === 0) return null;
  const common = args.operation === undefined ? ['documentId', 'expect'] : COMMON;
  const accepted = [...new Set([...own, ...common])].join(', ');
  const call = args.operation === undefined ? tool : `${tool}.${operation}`;
  return `${call} does not use: ${unused.join(', ')} (accepts: ${accepted})${correction(call, unused)}`;
}

/**
 * Fail fast with a clear message on a param the operation does not use, or a missing required one.
 * Compensates for the flat schema, where every param is optional.
 */
export function checkParams(tool: string, args: Record<string, unknown>, table: ParamTable): void {
  const unused = unusedParams(tool, args, table);
  if (unused) throw new UserError(`${unused}; nothing applied`);
  const operation = String(args.operation);
  const missing = (table.required[operation] ?? []).filter((name) => args[name] == null);
  if (missing.length > 0) {
    throw new UserError(`${tool}.${operation} requires: ${missing.join(', ')}`);
  }
}

/** A failed call that has already undone its own edits */
export class RolledBackError extends UserError {}
