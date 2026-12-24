/**
 * A guessed name that can only mean one thing is taken as that thing. Everything else stays as sent,
 * for the strict checks to refuse.
 */
import { OPERATIONS } from './registry.js';

type Params = Record<string, unknown>;
interface Call {
  tool: string;
  operation: string;
  params: Params;
}

const has = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const isObject = (value: unknown): value is Params =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Clients show the tools as mcp__<server>__<tool>; a step may name them that way */
export const shortName = (tool: string): string => tool.replace(/^mcp__.+__/, '');

const toolsWith = (operation: string): string[] =>
  Object.keys(OPERATIONS).filter((tool) => has(OPERATIONS[tool], operation));

const SEARCHED = ['find', 'pattern', 'query', 'searchText'];
const given = (params: Params, names: string[]) => names.some((name) => params[name] != null);

/**
 * Words and numbers that say where an item stands, not what it says. As text they would match an item
 * that only happens to hold them ("2." in "release 2.0", "last" in "elastic").
 */
const POSITION =
  /^(?:[\d\s#.,:;()[\]+-]|(?<=\d)(?:st|nd|rd|th)|\b(?:the|item|entry|task|number|no|nr|line|row|index|bullet|checkbox|of|to|end|first|second|third|fourth|fifth|last|next|previous|final|top|bottom|one|two|three|four|five|all|and)\b)*$/i;

/** Not moved to the tool that has it: it replaces the whole document, and a section may be meant */
const NEVER_MOVED = ['set_content'];

function operationAlias({ tool, operation, params }: Call): string {
  // named lines are copied by copy_text, whatever the call was named
  const lines = params.startLine != null && params.endLine != null && params.headingText == null;
  if (tool === 'clipboard' && /^(copy|cut)_block$/.test(operation) && lines) {
    return operation.replace('block', 'text');
  }
  // `text` alone does not count: find_heading takes it
  const search = tool === 'search' && (operation === 'find' || operation === 'text');
  return search && given(params, SEARCHED) ? 'find_text' : operation;
}

/** Another spelling of a param; two different values stay, to be refused */
function rename(params: Params, from: string, to: string): void {
  if (params[from] == null || (params[to] != null && params[to] !== params[from])) return;
  params[to] = params[from];
  delete params[from];
}

function paramAliases(call: string, params: Params): Params {
  const out = { ...params };
  if (call === 'search.find_text') {
    // not `text`: the tool has that param for find_heading, so here it is refused
    for (const name of ['find', 'pattern', 'query']) rename(out, name, 'searchText');
  }
  // an item number is a number: words that name no position can only be the item's text
  const words = typeof out.item === 'string' && !POSITION.test(out.item);
  if (call === 'data.list_toggle_task' && words) rename(out, 'item', 'text');
  return out;
}

function canonical({ tool, operation, params }: Call): Call {
  const owners = toolsWith(operation);
  // an operation that only one tool has can only be that one
  const owner = owners.length === 1 && !NEVER_MOVED.includes(operation) ? owners[0] : tool;
  const call = { tool: owner, operation, params };
  const name = operationAlias(call);
  return { tool: owner, operation: name, params: paramAliases(`${owner}.${name}`, params) };
}

/** A sequence step under the names it can only mean */
export function canonicalStep<T>(step: T): T {
  if (!isObject(step) || typeof step.tool !== 'string') return step;
  const tool = shortName(step.tool);
  const params = step.params ?? {};
  if (typeof step.operation !== 'string' || !isObject(params)) return { ...step, tool };
  const call = canonical({ tool, operation: step.operation, params });
  // a repeat of the step's own name inside params follows it
  if (call.params.operation === step.operation) delete call.params.operation;
  if (call.params.tool === step.tool) delete call.params.tool;
  return {
    ...step,
    tool: call.tool,
    operation: call.operation,
    ...(step.params !== undefined && { params: call.params })
  };
}

/** A call of one tool with its params nested as in a sequence step, taken apart */
function unnested(args: Params): Params {
  const { params, ...rest } = args;
  let nested: unknown = params;
  if (typeof nested === 'string') {
    try {
      nested = JSON.parse(nested);
    } catch {
      return args;
    }
  }
  if (!isObject(nested)) return args;
  const differs = Object.keys(nested).some((key) => has(rest, key) && rest[key] !== nested[key]);
  return differs ? args : { ...rest, ...nested };
}

/** The arguments of a call under the names they can only mean; the tool called stays */
export function canonicalArgs(tool: string, args: unknown): unknown {
  if (!isObject(args)) return args;
  if (tool === 'execute_sequence') {
    const { operations } = args;
    return Array.isArray(operations)
      ? { ...args, operations: operations.map(canonicalStep) }
      : args;
  }
  const flat = unnested(args);
  const { documentId, operation, expect, ...params } = flat;
  if (typeof operation !== 'string') return flat;
  const call = canonical({ tool, operation, params });
  if (call.tool !== tool) return flat; // the refusal names the tool to call
  return {
    ...(documentId !== undefined && { documentId }),
    ...(expect !== undefined && { expect }),
    operation: call.operation,
    ...call.params
  };
}

/** Names that more or less than a section can be meant by: the hint says what each call takes away */
const SCOPED: Record<string, string> = {
  set_content:
    'document set_content replaces the whole document; for one section use section replace_body',
  delete: 'section delete {path} removes a section; document delete closes the whole document'
};

/** What to call instead of an operation the tool does not have */
export function operationHint(tool: string, operation: string): string {
  if (has(SCOPED, operation) && !toolsWith(operation).includes(tool)) return SCOPED[operation];
  if (tool === 'search' && (operation === 'find' || operation === 'text')) {
    return 'for text call find_text {searchText}, for headings find_heading {text}';
  }
  const owners = toolsWith(operation);
  if (owners.length > 0 && !owners.includes(tool)) {
    return `call ${owners.join(' or ')} with operation "${operation}"`;
  }
  const own = has(OPERATIONS, tool) ? Object.keys(OPERATIONS[tool]) : [];
  return `${tool} has: ${own.join(', ')}`;
}
