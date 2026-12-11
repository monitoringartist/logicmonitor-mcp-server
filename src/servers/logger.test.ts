/**
 * Tests for HTTP transport logger and HTML escaping (`src/servers/logger.ts`).
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { createHttpLogger, escapeHtml } from './logger.js';

describe('logger utilities', () => {
  let logSpy: jest.SpiedFunction<typeof console.log>;

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  describe('escapeHtml', () => {
    it('escapes &, <, >, ", and single quotes', () => {
      expect(escapeHtml('<script>alert("x" & \'y\')</script>')).toBe(
        '&lt;script&gt;alert(&quot;x&quot; &amp; &#039;y&#039;)&lt;/script&gt;',
      );
    });

    it('returns empty string for empty input', () => {
      expect(escapeHtml('')).toBe('');
    });
  });

  describe('createHttpLogger', () => {
    it('respects log level thresholds', () => {
      const log = createHttpLogger('warn', 'json');
      log('debug', 'hidden debug');
      log('info', 'hidden info');
      log('warn', 'shown warn');
      log('error', 'shown error');

      expect(logSpy).toHaveBeenCalledTimes(2);
      const first = JSON.parse(logSpy.mock.calls[0][0] as string);
      const second = JSON.parse(logSpy.mock.calls[1][0] as string);
      expect(first.level).toBe('WARN');
      expect(first.message).toBe('shown warn');
      expect(second.level).toBe('ERROR');
      expect(second.message).toBe('shown error');
    });

    it('emits structured sanitized JSON entries with optional data and requestId', () => {
      const log = createHttpLogger('debug', 'json');
      log('debug', 'Incoming request', { access_token: 'supersecrettoken123', path: '/mcp' }, 'req-42');

      expect(logSpy).toHaveBeenCalledTimes(1);
      const entry = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(entry.level).toBe('DEBUG');
      expect(entry.message).toBe('Incoming request');
      expect(entry.requestId).toBe('req-42');
      expect(entry.data.path).toBe('/mcp');
      expect(entry.data.access_token).toContain('[REDACTED]');
    });

    it('formats human-readable output with colors, emojis, requestId, and sanitized data', () => {
      const log = createHttpLogger('debug', 'human');
      log('debug', 'debug msg');
      log('info', 'info msg', undefined, 'req-1');
      log('warn', 'warn msg', { password: 'secretpassword' });
      log('error', 'error msg', { detail: 'boom' }, 'req-2');

      expect(logSpy).toHaveBeenCalledTimes(4);
      expect(logSpy.mock.calls[0][0]).toContain('DEBUG');
      expect(logSpy.mock.calls[1][0]).toContain('[req-1]');
      expect(logSpy.mock.calls[2][0]).toContain('WARN');
      expect(logSpy.mock.calls[2][0]).toContain('[REDACTED]');
      expect(logSpy.mock.calls[3][0]).toContain('ERROR');
      expect(logSpy.mock.calls[3][0]).toContain('[req-2]');
      expect(logSpy.mock.calls[3][0]).toContain('"detail": "boom"');
    });
  });
});
