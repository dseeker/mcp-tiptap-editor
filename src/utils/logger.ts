// stderr-only logger: stdout carries JSON-RPC. MCP_LOG_PATH also appends to <path>/logs/.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
type LogMeta = Record<string, unknown>;
const LEVELS = ['error', 'warn', 'info', 'debug'] as const;
function write(level: (typeof LEVELS)[number], message: string, meta?: LogMeta): void {
  const max = LEVELS.indexOf(process.env.MCP_LOG_LEVEL as typeof level);
  if (LEVELS.indexOf(level) > (max < 0 ? LEVELS.indexOf('info') : max)) return;
  try {
    const entry = { level, message, service: 'tiptap-editor', ...meta };
    const line = JSON.stringify({ ...entry, timestamp: new Date().toISOString() }) + '\n';
    const root = process.env.MCP_LOG_PATH;
    if (!root || process.env.MCP_LOG_CONSOLE === 'true') process.stderr.write(line);
    if (!root) return;
    mkdirSync(join(root, 'logs'), { recursive: true });
    appendFileSync(join(root, 'logs', 'combined.log'), line);
    if (level === 'error') appendFileSync(join(root, 'logs', 'error.log'), line);
  } catch {
    // logging must never break a tool call
  }
}
export const log = {
  info: (message: string, meta?: LogMeta) => write('info', message, meta),
  warn: (message: string, meta?: LogMeta) => write('warn', message, meta),
  debug: (message: string, meta?: LogMeta) => write('debug', message, meta),
  error: (message: string, error?: unknown, meta?: LogMeta) => {
    const cause = error instanceof Error ? { error: error.message, stack: error.stack } : { error };
    write('error', message, { ...cause, ...meta });
  },
  mcpCall: (toolName: string, params: unknown, executionTime?: number) =>
    write('info', 'MCP Tool Called', { toolName, params, executionTime }),
  workflowyRequest: (operation: string, params: unknown) =>
    write('debug', 'Workflowy API Request', { operation, params }),
  performance: (operation: string, duration: number) =>
    write('info', 'Performance Metric', { operation, duration }),
  tokenLimitWarning: (operation: string, tokenCount: number) =>
    write('warn', 'Token Limit Warning', { operation, tokenCount })
};
export default log;
