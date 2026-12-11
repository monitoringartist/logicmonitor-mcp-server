/**
 * Tests for experimental tools opt-in gating, tool metadata, scopes,
 * and `exp_search_logs` / `exp_translate_log_query` handler dispatch.
 */

import { describe, it, expect, jest } from '@jest/globals';
import {
  getLogicMonitorTools,
  getAllDeclaredLogicMonitorTools,
  getExperimentalToolNames,
  isExperimentalTool,
  applyExperimentalToolOverrides,
  getExperimentalToolOverrides,
  getShadowingExperimentalTool,
} from '../tools.js';
import { LogicMonitorHandlers } from './index.js';
import { createMockClient } from '../fixtures-helpers.js';
import { ErrorCodes, MCPError } from '../../utils/core/error-handler.js';
import { LogicMonitorApiError } from '../../utils/core/lm-error.js';
import { ScopeManager } from '../../utils/core/scope-manager.js';
import { sanitizeForLogging } from '../../servers/logger.js';

describe('Experimental MCP tools', () => {
  describe('tool discovery and opt-in', () => {
    it('excludes experimental tools by default', () => {
      const stableAll = getLogicMonitorTools(false);
      const stableReadOnly = getLogicMonitorTools(true);

      expect(stableAll.map(t => t.name)).not.toContain('exp_search_logs');
      expect(stableReadOnly.map(t => t.name)).not.toContain('exp_search_logs');
      expect(stableAll.map(t => t.name)).not.toContain('exp_translate_log_query');
      expect(stableReadOnly.map(t => t.name)).not.toContain('exp_translate_log_query');
    });

    it('includes experimental tools with exp_ prefix when includeExperimental is true', () => {
      const allWithExp = getLogicMonitorTools(false, true);
      const readOnlyWithExp = getLogicMonitorTools(true, true);

      expect(allWithExp.map(t => t.name)).toContain('exp_search_logs');
      expect(readOnlyWithExp.map(t => t.name)).toContain('exp_search_logs');
      expect(allWithExp.map(t => t.name)).toContain('exp_translate_log_query');
      expect(readOnlyWithExp.map(t => t.name)).toContain('exp_translate_log_query');
      expect(getExperimentalToolNames()).toEqual(
        expect.arrayContaining(['exp_search_logs', 'exp_translate_log_query']),
      );
      expect(getExperimentalToolNames().every(name => name.startsWith('exp_'))).toBe(true);
      expect(isExperimentalTool('exp_search_logs')).toBe(true);
      expect(isExperimentalTool('exp_translate_log_query')).toBe(true);
      expect(isExperimentalTool('list_resources')).toBe(false);
    });

    it('disables matching non-exp_ standard tools (search_logs) when exp_ tools are enabled', () => {
      const stableAll = getLogicMonitorTools(false, false);
      const stableReadOnly = getLogicMonitorTools(true, false);
      const allWithExp = getLogicMonitorTools(false, true);
      const readOnlyWithExp = getLogicMonitorTools(true, true);

      // Standard search_logs is present when experimental tools are disabled
      expect(stableAll.map(t => t.name)).toContain('search_logs');
      expect(stableReadOnly.map(t => t.name)).toContain('search_logs');

      // When experimental tools are enabled, exp_search_logs replaces search_logs
      expect(allWithExp.map(t => t.name)).toContain('exp_search_logs');
      expect(allWithExp.map(t => t.name)).not.toContain('search_logs');
      expect(readOnlyWithExp.map(t => t.name)).toContain('exp_search_logs');
      expect(readOnlyWithExp.map(t => t.name)).not.toContain('search_logs');

      // Override helpers report the disabled standard tool
      expect(getExperimentalToolOverrides(false)).toEqual([
        { disabledTool: 'search_logs', experimentalTool: 'exp_search_logs' },
      ]);
      expect(getShadowingExperimentalTool('search_logs')).toBe('exp_search_logs');
      expect(getShadowingExperimentalTool('list_resources')).toBeUndefined();
      expect(getShadowingExperimentalTool('exp_search_logs')).toBeUndefined();

      // Respects enabledToolNames allowlist when exp_search_logs is not included
      expect(getExperimentalToolOverrides(false, ['get_resource', 'search_logs'])).toEqual([]);
      expect(getShadowingExperimentalTool('search_logs', false, ['get_resource', 'search_logs'])).toBeUndefined();
      expect(getExperimentalToolOverrides(false, ['search_logs', 'exp_search_logs'])).toEqual([
        { disabledTool: 'search_logs', experimentalTool: 'exp_search_logs' },
      ]);

      // applyExperimentalToolOverrides removes shadowed standard tools and reports overrides
      const allDeclared = getAllDeclaredLogicMonitorTools(false);
      expect(allDeclared.map(t => t.name)).toEqual(expect.arrayContaining(['search_logs', 'exp_search_logs']));
      const applied = applyExperimentalToolOverrides(allDeclared);
      expect(applied.tools.map(t => t.name)).toContain('exp_search_logs');
      expect(applied.tools.map(t => t.name)).not.toContain('search_logs');
      expect(applied.overrides).toEqual([
        { disabledTool: 'search_logs', experimentalTool: 'exp_search_logs' },
      ]);
    });

    it('declares valid schema and read-only annotations on exp_search_logs without custom auth details', () => {
      const tool = getLogicMonitorTools(false, true).find(t => t.name === 'exp_search_logs');
      expect(tool).toBeDefined();
      expect(tool?.annotations).toEqual({
        title: '[Experimental] Search/query logs',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool?.inputSchema.additionalProperties).toBe(false);
      expect(tool?.description).toMatch(/EXPERIMENTAL/i);
      expect(tool?.description).not.toMatch(/LM_JSESSIONID|LM_USERNAME|LM_PASSWORD|LM_BEARER_TOKEN|portal session/i);
      expect(tool?.description).toMatch(/LogicMonitor Query Language \(LQL\)/);
      expect(tool?.description).toMatch(/exp_translate_log_query/);
      expect(tool?.description).toMatch(/AI-generated/i);
      expect((tool?.inputSchema.properties as any)?.fields?.items?.type).toBe('string');
    });

    it('assigns read scope to experimental log tools in ScopeManager', () => {
      expect(ScopeManager.getToolScopes('exp_search_logs')).toEqual(['mcp:tools', 'lm:read']);
      expect(ScopeManager.getToolScopes('exp_translate_log_query')).toEqual(['mcp:tools', 'lm:read']);
    });

    it('declares valid schema and read-only annotations on exp_translate_log_query without custom auth details', () => {
      const tool = getLogicMonitorTools(false, true).find(t => t.name === 'exp_translate_log_query');
      expect(tool).toBeDefined();
      expect(tool?.annotations).toEqual({
        title: '[Experimental] Translate English log query',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool?.inputSchema.additionalProperties).toBe(false);
      expect(tool?.inputSchema.required).toEqual(['query']);
      expect(tool?.description).toMatch(/EXPERIMENTAL/i);
      expect(tool?.description).not.toMatch(/LM_JSESSIONID|LM_USERNAME|LM_PASSWORD|LM_BEARER_TOKEN|portal session/i);
      expect(tool?.description).toMatch(/AI-generated/i);
      expect(tool?.description).toMatch(/exp_search_logs/);
    });

    it('redacts jsessionid fields in logger sanitization', () => {
      const sanitized = sanitizeForLogging({
        lmJsessionId: 'SUPERSECRETJSESSIONID123456',
        jsessionid: 'ANOTHERSECRETJSESSIONID',
      });
      expect(sanitized.lmJsessionId).toContain('[REDACTED]');
      expect(sanitized.jsessionid).toContain('[REDACTED]');
    });
  });

  describe('handler gating and dispatch', () => {
    it('rejects experimental tool execution when enableExperimentalTools is not enabled', async () => {
      const client = createMockClient();
      const handlers = new LogicMonitorHandlers(client);

      await expect(
        handlers.handleToolCall('exp_search_logs', { query: '_partition=default *' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
      });
      expect(client.searchLogs).not.toHaveBeenCalled();

      await expect(
        handlers.handleToolCall('exp_translate_log_query', { query: 'Show error logs' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
      });
      expect(client.translateLogQuery).not.toHaveBeenCalled();
    });

    it('rejects standard search_logs calls when exp_search_logs is enabled', async () => {
      const client = createMockClient({
        searchLogsV3: jest.fn(async () => ({ items: [] })),
      });
      const handlers = new LogicMonitorHandlers(client, { enableExperimentalTools: true });

      await expect(
        handlers.handleToolCall('search_logs', { query: 'error' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INVALID_PARAMETERS,
        details: expect.objectContaining({
          toolName: 'search_logs',
          replacedBy: 'exp_search_logs',
        }),
      });
      expect(client.searchLogsV3).not.toHaveBeenCalled();
    });

    it('allows standard search_logs calls when enabledTools excludes exp_search_logs', async () => {
      const client = createMockClient({
        searchLogsV3: jest.fn(async () => ({ items: [] })),
      });
      const handlers = new LogicMonitorHandlers(client, {
        enableExperimentalTools: true,
        enabledTools: ['search_logs'],
      });

      const res = await handlers.handleToolCall('search_logs', { query: 'error' });
      expect(res).toEqual({ items: [] });
      expect(client.searchLogsV3).toHaveBeenCalled();
    });

    it('dispatches exp_translate_log_query to client.translateLogQuery when enableExperimentalTools is true', async () => {
      const mockResult = {
        notification: {},
        query: '_message ~ "error"',
      };
      const client = createMockClient({
        translateLogQuery: jest.fn(async () => mockResult),
      });
      const handlers = new LogicMonitorHandlers(client, {
        enableExperimentalTools: true,
        readOnly: true,
      });

      const res = await handlers.handleToolCall('exp_translate_log_query', {
        query: 'Show error logs',
      });

      expect(res).toEqual(mockResult);
      expect(client.translateLogQuery).toHaveBeenCalledWith({
        query: 'Show error logs',
      });
    });

    it('dispatches exp_search_logs to client.searchLogs when enableExperimentalTools is true', async () => {
      const mockResult = {
        data: { byId: { logs: {} }, allIds: [] },
        meta: { progress: 1, totalCount: 0, queryId: 'q-1' },
      };
      const client = createMockClient({
        searchLogs: jest.fn(async () => mockResult),
      });
      const handlers = new LogicMonitorHandlers(client, {
        enableExperimentalTools: true,
        readOnly: true,
      });
      const progressCb = jest.fn(async () => {});

      const res = await handlers.handleToolCall(
        'exp_search_logs',
        {
          query: '_partition=default error',
          queryType: 'raw',
          perPageCount: 25,
          isAsync: true,
          startAtMS: 1700000000000,
          endAtMS: 1700003600000,
        },
        progressCb,
      );

      expect(res).toEqual(mockResult);
      expect(client.searchLogs).toHaveBeenCalledWith(
        expect.objectContaining({
          query: '_partition=default error',
          queryType: 'raw',
          perPageCount: 25,
          isAsync: true,
          startAtMS: 1700000000000,
          endAtMS: 1700003600000,
        }),
        progressCb,
      );
    });

    it('propagates MCPError from client.searchLogs cleanly', async () => {
      const client = createMockClient({
        searchLogs: jest.fn(async () => {
          throw new MCPError('Missing portal auth', ErrorCodes.AUTHENTICATION_FAILED);
        }),
      });
      const handlers = new LogicMonitorHandlers(client, { enableExperimentalTools: true });

      await expect(handlers.handleToolCall('exp_search_logs', {})).rejects.toMatchObject({
        code: ErrorCodes.AUTHENTICATION_FAILED,
        message: 'Missing portal auth',
      });
    });

    it('returns experimental API v4 contextual suggestions on 404/406/415/500 API errors', async () => {
      const client = createMockClient({
        searchLogs: jest.fn(async () => {
          throw new LogicMonitorApiError('LogicMonitor API v4 Error: 404', {
            status: 404,
            errorMessage: 'Not Found',
            path: '/log/search',
          });
        }),
        translateLogQuery: jest.fn(async () => {
          throw new LogicMonitorApiError('LogicMonitor API v4 Error: 500', {
            status: 500,
            errorCode: 1500,
            errorMessage: 'Failed to generate query',
            errorDetail: { type: 'error', message: 'Off-topic prompt' },
            path: '/log/query/english',
          });
        }),
      });
      const handlers = new LogicMonitorHandlers(client, { enableExperimentalTools: true });

      try {
        await handlers.handleToolCall('exp_search_logs', {});
        throw new Error('Expected error');
      } catch (err) {
        expect(err).toBeInstanceOf(MCPError);
        const mcpErr = err as MCPError;
        expect(mcpErr.code).toBe(ErrorCodes.API_REQUEST_FAILED);
        expect(mcpErr.details?.experimental).toBe(true);
        expect(mcpErr.suggestions?.join(' ')).toMatch(/unofficial LogicMonitor internal API v4/i);
      }

      try {
        await handlers.handleToolCall('exp_translate_log_query', { query: 'weather?' });
        throw new Error('Expected error');
      } catch (err) {
        expect(err).toBeInstanceOf(MCPError);
        const mcpErr = err as MCPError;
        expect(mcpErr.code).toBe(ErrorCodes.API_REQUEST_FAILED);
        expect(mcpErr.details?.experimental).toBe(true);
        expect(mcpErr.suggestions?.join(' ')).toMatch(/Log Copilot returns HTTP 500/i);
        expect(mcpErr.suggestions?.join(' ')).toMatch(/exp_search_logs/);
      }
    });
  });
});
