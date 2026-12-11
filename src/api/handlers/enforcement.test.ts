/**
 * Tests for call-time enforcement (`readOnly`, `enabledTools`, collapsed
 * `enabledTools` alignment), shared `resolveServerTools`, and `LM_COMPANY`
 * subdomain validation.
 */

import { describe, it, expect, jest } from '@jest/globals';
import {
  resolveServerTools,
  expandEnabledToolNames,
  getLogicMonitorTools,
} from '../tools.js';
import { LogicMonitorHandlers } from './index.js';
import { createMockClient } from '../fixtures-helpers.js';
import { ErrorCodes } from '../../utils/core/error-handler.js';
import { BaseClient, isValidLmCompany } from '../client/base-client.js';

describe('call-time enforcement, resolveServerTools, and LM_COMPANY validation', () => {
  describe('resolveServerTools', () => {
    it('filters by readOnly, enabledTools, exp_ overrides, and collapse in one consistent pipeline', () => {
      const res = resolveServerTools({
        readOnly: true,
        enableExperimentalTools: true,
        enabledTools: ['list_resources', 'get_resource', 'search_logs', 'exp_search_logs', 'does_not_exist'],
        collapseToolsLevel1: true,
      });

      expect(res.unknownEnabledTools).toEqual(['does_not_exist']);
      expect(res.overrides).toEqual([
        { disabledTool: 'search_logs', experimentalTool: 'exp_search_logs' },
      ]);
      // list_resources + get_resource collapse into manage_resource; exp_search_logs passes through; search_logs disabled
      expect(res.tools.map(t => t.name)).toEqual(['exp_search_logs', 'manage_resource']);
      expect(Array.from(res.collapseRoutes!.get('manage_resource')!.operations.keys())).toEqual([
        'list',
        'get',
      ]);
    });

    it('keeps search_logs when enabledTools excludes exp_search_logs', () => {
      const res = resolveServerTools({
        readOnly: true,
        enableExperimentalTools: true,
        enabledTools: ['search_logs', 'get_resource'],
      });

      expect(res.overrides).toEqual([]);
      expect(res.tools.map(t => t.name)).toEqual(['get_resource', 'search_logs']);
    });

    it('expands @readonly preset (case-insensitive) to allow all read-only tools plus specific write tools', () => {
      const readOnlyCount = getLogicMonitorTools(true, false).length;
      const expanded = expandEnabledToolNames(['@READONLY', 'execute_diagnosticsource', '']);
      expect(expanded).toHaveLength(readOnlyCount + 1);
      expect(expanded).toContain('list_resources');
      expect(expanded).toContain('execute_diagnosticsource');

      const res = resolveServerTools({
        readOnly: false,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
      });
      const names = res.tools.map(t => t.name);
      expect(res.unknownEnabledTools).toEqual([]);
      expect(names).toHaveLength(readOnlyCount + 1);
      expect(names).toContain('list_resources');
      expect(names).toContain('execute_diagnosticsource');
      expect(names).not.toContain('delete_resource');
      expect(names).not.toContain('execute_remediation');

      // With readOnly: true, write tools remain strictly blocked even if listed alongside @readonly
      const strictRo = resolveServerTools({
        readOnly: true,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
      });
      expect(strictRo.tools.map(t => t.name)).not.toContain('execute_diagnosticsource');
      expect(strictRo.unknownEnabledTools).toEqual(['execute_diagnosticsource']);

      // With experimental tools enabled, @readonly includes exp_* read-only tools and disables search_logs
      const withExp = resolveServerTools({
        readOnly: false,
        enableExperimentalTools: true,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
      });
      expect(withExp.overrides).toEqual([
        { disabledTool: 'search_logs', experimentalTool: 'exp_search_logs' },
      ]);
      expect(withExp.tools.map(t => t.name)).toContain('exp_search_logs');
      expect(withExp.tools.map(t => t.name)).toContain('execute_diagnosticsource');
      expect(withExp.tools.map(t => t.name)).not.toContain('search_logs');

      // With Level 1 + Level 2 collapsing, execute_diagnosticsource folds into manage_diagnosticsource
      const collapsed = resolveServerTools({
        readOnly: false,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
        collapseToolsLevel1: true,
        collapseToolsLevel2: true,
      });
      const diagOps = Array.from(collapsed.collapseRoutes!.get('manage_diagnosticsource')!.operations.keys());
      expect(diagOps).toEqual(['list', 'get', 'execute']);
    });
  });

  describe('LogicMonitorHandlers call-time readOnly and enabledTools enforcement', () => {
    it('blocks non-collapsed write tool calls when readOnly is true', async () => {
      const client = createMockClient({
        deleteDevice: jest.fn(async () => ({})),
      });
      const handlers = new LogicMonitorHandlers(client, { readOnly: true });

      await expect(
        handlers.handleToolCall('delete_resource', { deviceId: 1 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
        details: expect.objectContaining({ toolName: 'delete_resource', readOnly: true }),
      });
      expect(client.deleteDevice).not.toHaveBeenCalled();

      // Read-only tool still succeeds
      await expect(handlers.handleToolCall('get_resource', { deviceId: 1 })).resolves.toBeDefined();
    });

    it('blocks tool calls outside the enabledTools allowlist (non-collapsed and collapsed)', async () => {
      const client = createMockClient({
        getDevice: jest.fn(async () => ({ id: 1 })),
        listAlerts: jest.fn(async () => ({ total: 0, items: [] })),
      });
      const handlers = new LogicMonitorHandlers(client, {
        readOnly: true,
        enabledTools: ['get_resource'],
      });

      await expect(handlers.handleToolCall('get_resource', { deviceId: 1 })).resolves.toEqual({ id: 1 });
      await expect(
        handlers.handleToolCall('list_alerts', {}),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
        details: expect.objectContaining({ toolName: 'list_alerts', enabledToolsConfigured: true }),
      });
      expect(client.listAlerts).not.toHaveBeenCalled();
    });

    it('keeps collapse routing aligned with enabledTools (single enabled CRUD tool stays callable directly)', async () => {
      const client = createMockClient({
        getDevice: jest.fn(async () => ({ id: 7 })),
        listResources: jest.fn(async () => ({ total: 0, items: [] })),
      });
      // Only get_resource is enabled -> does NOT collapse into manage_resource
      const handlers = new LogicMonitorHandlers(client, {
        readOnly: false,
        collapseToolsLevel1: true,
        enabledTools: ['get_resource'],
      });

      await expect(handlers.handleToolCall('get_resource', { deviceId: 7 })).resolves.toEqual({ id: 7 });
      await expect(handlers.handleToolCall('list_resources', {})).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
      });

      // When both list_resources and get_resource are enabled -> collapses into manage_resource
      const collapsedHandlers = new LogicMonitorHandlers(client, {
        readOnly: false,
        collapseToolsLevel1: true,
        enabledTools: ['list_resources', 'get_resource'],
      });
      await expect(
        collapsedHandlers.handleToolCall('manage_resource', { operation: 'get', deviceId: 7 }),
      ).resolves.toEqual({ id: 7 });
      await expect(
        collapsedHandlers.handleToolCall('manage_resource', { operation: 'delete', deviceId: 7 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INVALID_PARAMETERS,
      });
    });

    it('enforces @readonly preset plus explicit write tools at call time', async () => {
      const client = createMockClient({
        getDevice: jest.fn(async () => ({ id: 1 })),
        executeDiagnosticSource: jest.fn(async () => ({ output: 'ok' })),
        deleteDevice: jest.fn(async () => ({})),
        searchLogsV3: jest.fn(async () => ({ items: [] })),
      });

      const handlers = new LogicMonitorHandlers(client, {
        readOnly: false,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
      });

      await expect(handlers.handleToolCall('get_resource', { deviceId: 1 })).resolves.toEqual({ id: 1 });
      await expect(
        handlers.handleToolCall('execute_diagnosticsource', { hostId: 1, diagnosticId: 2, hostDiagnosticSourceId: 3, includeOutput: true }),
      ).resolves.toEqual({ output: 'ok' });
      await expect(
        handlers.handleToolCall('delete_resource', { deviceId: 1 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
        details: expect.objectContaining({ toolName: 'delete_resource', enabledToolsConfigured: true }),
      });
      expect(client.deleteDevice).not.toHaveBeenCalled();

      // With experimental tools enabled + @readonly, search_logs is shadowed by exp_search_logs
      const expHandlers = new LogicMonitorHandlers(client, {
        readOnly: false,
        enableExperimentalTools: true,
        enabledTools: ['@readonly', 'execute_diagnosticsource'],
      });
      await expect(
        expHandlers.handleToolCall('search_logs', { query: 'error' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INVALID_PARAMETERS,
        details: expect.objectContaining({ toolName: 'search_logs', replacedBy: 'exp_search_logs' }),
      });
      expect(client.searchLogsV3).not.toHaveBeenCalled();
    });
  });

  describe('LM_COMPANY subdomain validation', () => {
    it('accepts valid DNS subdomain labels and rejects URLs/injection characters', () => {
      expect(isValidLmCompany('acme')).toBe(true);
      expect(isValidLmCompany('my-company-01')).toBe(true);
      expect(isValidLmCompany('a')).toBe(true);

      expect(isValidLmCompany('')).toBe(false);
      expect(isValidLmCompany('-bad')).toBe(false);
      expect(isValidLmCompany('bad-')).toBe(false);
      expect(isValidLmCompany('acme.logicmonitor.com')).toBe(false);
      expect(isValidLmCompany('evil.com#')).toBe(false);
      expect(isValidLmCompany('acme/path')).toBe(false);
      expect(isValidLmCompany('user@evil')).toBe(false);
      expect(isValidLmCompany('a'.repeat(64))).toBe(false);

      expect(() => new BaseClient({ company: 'evil.com#', bearerToken: 'tok' })).toThrow(
        /Invalid LogicMonitor company subdomain/,
      );
      expect(() => new BaseClient({ company: 'acme', bearerToken: 'tok' })).not.toThrow();
    });
  });
});
