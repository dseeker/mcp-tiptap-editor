/**
 * Tests that logging never writes to stdout, which carries the MCP JSON-RPC stream
 */

import { describe, test, expect, spyOn, beforeEach, afterEach, mock } from 'bun:test';
import log from '../utils/logger';

describe('STDIO safety', () => {
  let stdoutWrite: ReturnType<typeof spyOn>;
  let consoleLog: ReturnType<typeof spyOn>;
  let consoleInfo: ReturnType<typeof spyOn>;
  let consoleDebug: ReturnType<typeof spyOn>;
  let consoleWarn: ReturnType<typeof spyOn>;

  beforeEach(() => {
    stdoutWrite = spyOn(process.stdout, 'write').mockImplementation(() => true);
    consoleLog = spyOn(console, 'log').mockImplementation(() => {});
    consoleInfo = spyOn(console, 'info').mockImplementation(() => {});
    consoleDebug = spyOn(console, 'debug').mockImplementation(() => {});
    consoleWarn = spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    mock.restore();
  });

  test('logger levels never write to stdout', () => {
    log.info('info message', { key: 'value' });
    log.debug('debug message');
    log.warn('warn message');
    log.error('error message', new Error('boom'));
    log.mcpCall('some_tool', { a: 1 }, 5);
    log.workflowyRequest('op', { a: 1 });
    log.performance('op', 12);
    log.tokenLimitWarning('op', 30000);

    expect(stdoutWrite).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
    expect(consoleInfo).not.toHaveBeenCalled();
    expect(consoleDebug).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });
});
