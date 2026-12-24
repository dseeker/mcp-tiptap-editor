export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `tool.operation` of a call, or the tool alone when it names none */
export const callName = (tool: string, operation: unknown): string =>
  typeof operation === 'string' && operation ? `${tool}.${operation}` : tool;

/** The one format of a failed call: `Error in <call>: <message>`, naming the call once */
export function toolError(call: string, error: unknown): string {
  const prefix = `Error in ${call}: `;
  let message = errorMessage(error);
  if (message.startsWith(prefix)) message = message.slice(prefix.length);
  else if (message.startsWith('Error in ')) return message;
  for (const own of [`${call}: `, `${call} `]) {
    if (message.startsWith(own)) message = message.slice(own.length);
  }
  return prefix + message;
}
