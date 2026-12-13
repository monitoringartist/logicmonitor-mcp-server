/**
 * Tests for MCP tools, client methods, handlers, scopes, and field schemas
 * added from the LogicMonitor OpenAPI v3 specification (`spec/lm-openapi-v3.json`).
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { LogicMonitorClient } from './client.js';
import { LogicMonitorHandlers } from './handlers.js';
import { getLogicMonitorTools, isExperimentalTool } from './tools.js';
import { FIELD_SCHEMAS, TOOL_FIELD_SCHEMA } from './field-schemas.js';
import { ScopeManager } from '../utils/core/scope-manager.js';

function makeOkResponse(body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('OpenAPI v3 tools (client + handlers + scopes + field-schemas)', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock<typeof fetch>;
  let client: LogicMonitorClient;
  let handlers: LogicMonitorHandlers;

  beforeEach(() => {
    fetchMock = jest.fn<typeof fetch>().mockResolvedValue(makeOkResponse({ ok: true, items: [], total: 0 }));
    global.fetch = fetchMock;
    client = new LogicMonitorClient({
      company: 'acme',
      bearerToken: 'lm-bearer-token',
      maxRetries: 0,
    });
    handlers = new LogicMonitorHandlers(client, { readOnly: false });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const cases: Array<{
    tool: string;
    args: Record<string, unknown>;
    expectedMethod: string;
    expectedPath: string;
    readOnly: boolean;
  }> = [
    // Logs (official v3)
    {
      tool: 'search_logs',
      args: { query: 'error', startAtMS: 1700000000000, endAtMS: 1700003600000, queryType: 'raw', perPageCount: 25, isAsync: true, fields: ['_message'] },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/log/search',
      readOnly: true,
    },
    {
      tool: 'poll_log_search',
      args: { queryId: 'q-123' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/log/search/q-123',
      readOnly: true,
    },
    {
      tool: 'stop_log_search',
      args: { queryId: 'q-123' },
      expectedMethod: 'DELETE',
      expectedPath: '/santaba/rest/log/search/q-123',
      readOnly: false,
    },
    {
      tool: 'export_log_alert_groups',
      args: { ids: '1,2' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/logpipelines/export?ids=1%2C2',
      readOnly: true,
    },
    {
      tool: 'import_log_alert_groups',
      args: { logAlertGroups: [{ name: 'grp1' }] },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/logpipelines/import',
      readOnly: false,
    },
    {
      tool: 'list_tracked_queries',
      args: { size: 10 },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/tracked/log?size=10',
      readOnly: true,
    },
    {
      tool: 'get_tracked_query',
      args: { queryId: 42 },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/tracked/log/42',
      readOnly: true,
    },
    {
      tool: 'create_tracked_query',
      args: { config: { version: '1', label: 'Errors', query: 'error' } },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/tracked/log',
      readOnly: false,
    },
    {
      tool: 'update_tracked_query',
      args: { queryId: 42, config: { version: '1', paused: true } },
      expectedMethod: 'PUT',
      expectedPath: '/santaba/rest/tracked/log/42',
      readOnly: false,
    },
    {
      tool: 'delete_tracked_query',
      args: { queryId: 42 },
      expectedMethod: 'DELETE',
      expectedPath: '/santaba/rest/tracked/log/42',
      readOnly: false,
    },

    // OTel Metrics
    {
      tool: 'query_otel_metrics',
      args: { query: 'up', scopeIds: ['s1'], time: 1700000000 },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/metrics/query',
      readOnly: true,
    },
    {
      tool: 'query_otel_metrics_range',
      args: { query: 'up', scopeIds: ['s1'], start: 1700000000, end: 1700003600, step: '60s' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/metrics/query-range',
      readOnly: true,
    },
    {
      tool: 'list_otel_metric_names',
      args: { contains: 'cpu', limit: 20 },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/metrics/metric-names',
      readOnly: true,
    },
    {
      tool: 'list_otel_metric_labels',
      args: { metric: 'cpu_usage', limit: 20 },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/metrics/labels',
      readOnly: true,
    },
    {
      tool: 'list_otel_metric_label_values',
      args: { key: 'env', metric: 'cpu_usage' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/metrics/label-values',
      readOnly: true,
    },

    // Service Insights Rules
    {
      tool: 'list_service_insights_rules',
      args: { size: 10, fields: 'name,isEnabled' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/serviceinsights/rules?size=10&fields=name%2CisEnabled',
      readOnly: true,
    },
    {
      tool: 'get_service_insights_rule',
      args: { ruleId: 'rule-1', fields: 'name,metadata' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1?fields=name%2Cmetadata',
      readOnly: true,
    },
    {
      tool: 'create_service_insights_rule',
      args: { config: { name: 'r1', cardinality: [], defaultCriticality: 'Low', serviceNamingPattern: [] } },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/serviceinsights/rules',
      readOnly: false,
    },
    {
      tool: 'update_service_insights_rule',
      args: { ruleId: 'rule-1', config: { name: 'r1', cardinality: [], defaultCriticality: 'High', serviceNamingPattern: [] } },
      expectedMethod: 'PUT',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1',
      readOnly: false,
    },
    {
      tool: 'delete_service_insights_rule',
      args: { ruleId: 'rule-1' },
      expectedMethod: 'DELETE',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1',
      readOnly: false,
    },
    {
      tool: 'get_service_insights_rule_metrics',
      args: { ruleId: 'rule-1', size: 5 },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1/metricList?size=5',
      readOnly: true,
    },
    {
      tool: 'get_service_insights_rule_datasources',
      args: { ruleId: 'rule-1', size: 5 },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1/referreddatasources?size=5',
      readOnly: true,
    },
    {
      tool: 'get_service_insights_rule_stats',
      args: { ruleId: 'rule-1', size: 5 },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/serviceinsights/rules/rule-1/stats?size=5',
      readOnly: true,
    },
    {
      tool: 'preview_service_insights_rule_group_hierarchy',
      args: { config: { name: 'r1' } },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/serviceinsights/rules/preview/grouphierarchy',
      readOnly: true,
    },
    {
      tool: 'preview_service_insights_rule_member_details',
      args: { config: { name: 'r1' }, selectedServiceDisplayName: 'svc-a' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/serviceinsights/rules/preview/servicememberdetails?selectedServiceDisplayName=svc-a',
      readOnly: true,
    },
    {
      tool: 'preview_service_insights_rule_member_instances',
      args: { config: { name: 'r1' }, selectedServiceDisplayName: 'svc-a' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/serviceinsights/rules/preview/servicememberinstancedetails?selectedServiceDisplayName=svc-a',
      readOnly: true,
    },
    {
      tool: 'preview_service_insights_rule_services',
      args: { config: { name: 'r1' }, ruleId: 'rule-1' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/serviceinsights/rules/preview/services?ruleId=rule-1',
      readOnly: true,
    },

    // Ansible & Action Tools
    {
      tool: 'create_ansible_integration',
      args: { config: { name: 'ansible-1', type: 'ansible_playbook' } },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/setting/integrations/ansible',
      readOnly: false,
    },
    {
      tool: 'get_ansible_integration',
      args: { integrationId: 7, fields: 'id,name,url' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/setting/integrations/ansible/7?fields=id%2Cname%2Curl',
      readOnly: true,
    },
    {
      tool: 'update_ansible_integration',
      args: { integrationId: 7, config: { name: 'ansible-1-updated' } },
      expectedMethod: 'PUT',
      expectedPath: '/santaba/rest/setting/integrations/ansible/7',
      readOnly: false,
    },
    {
      tool: 'execute_action_tool',
      args: { hostId: 10, integrationId: 7, playbookId: 3, alertId: 'LMA1' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/setting/actiontools/executeManually',
      readOnly: false,
    },
    {
      tool: 'list_resource_action_tools',
      args: { deviceId: 10, fields: 'id,name,executionStatus' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/setting/actiontools/10?fields=id%2Cname%2CexecutionStatus',
      readOnly: true,
    },
    {
      tool: 'search_action_tool_executions',
      args: { hostId: 10, playbookId: 3, executionStatus: 'SUCCESS' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/setting/actiontools/search',
      readOnly: true,
    },

    // Tenants & Tenant Registrations
    {
      tool: 'list_tenants',
      args: { fields: 'tenants,tenantDetails' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/tenants?fields=tenants%2CtenantDetails',
      readOnly: true,
    },
    {
      tool: 'create_tenant_registration',
      args: { tenantName: 'acme-prod', description: 'Production tenant' },
      expectedMethod: 'POST',
      expectedPath: '/santaba/rest/setting/tenants/registrations',
      readOnly: false,
    },
    {
      tool: 'get_tenant_registration',
      args: { registrationId: 5, fields: 'id,tenantName' },
      expectedMethod: 'GET',
      expectedPath: '/santaba/rest/setting/tenants/registrations/5?fields=id%2CtenantName',
      readOnly: true,
    },
    {
      tool: 'update_tenant_registration',
      args: { registrationId: 5, tenantName: 'acme-prod', description: 'Updated' },
      expectedMethod: 'PUT',
      expectedPath: '/santaba/rest/setting/tenants/registrations/5',
      readOnly: false,
    },
  ];

  it.each(cases)('dispatches $tool -> $expectedMethod $expectedPath with proper scope & metadata', async ({
    tool,
    args,
    expectedMethod,
    expectedPath,
    readOnly,
  }) => {
    const def = getLogicMonitorTools(false).find(t => t.name === tool);
    expect(def).toBeDefined();
    expect(def?.annotations?.readOnlyHint).toBe(readOnly);
    expect(isExperimentalTool(tool)).toBe(false);
    const expectedWriteScope = new Set([
      'create_ansible_integration',
      'update_ansible_integration',
      'execute_action_tool',
      'create_tenant_registration',
      'update_tenant_registration',
    ]).has(tool)
      ? 'lm:admin'
      : 'lm:write';
    expect(ScopeManager.getToolScopes(tool)).toEqual([
      'mcp:tools',
      readOnly ? 'lm:read' : expectedWriteScope,
    ]);

    await handlers.handleToolCall(tool, args);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`https://acme.logicmonitor.com${expectedPath}`);
    expect(init?.method).toBe(expectedMethod);
    expect((init?.headers as Record<string, string>)['X-Version']).toBe('3');
  });

  it('registers OpenAPI v3 field schemas for the new fields-supporting tools', () => {
    expect(TOOL_FIELD_SCHEMA['list_service_insights_rules']).toBe('ServiceInsightsRule');
    expect(TOOL_FIELD_SCHEMA['get_service_insights_rule']).toBe('ServiceInsightsRule');
    expect(TOOL_FIELD_SCHEMA['get_ansible_integration']).toBe('AnsibleIntegration');
    expect(TOOL_FIELD_SCHEMA['list_resource_action_tools']).toBe('HostActionTool');
    expect(TOOL_FIELD_SCHEMA['list_tenants']).toBe('Tenant');
    expect(TOOL_FIELD_SCHEMA['get_tenant_registration']).toBe('TenantRegistration');

    expect(FIELD_SCHEMAS.ServiceInsightsRule).toContain('serviceNamingPattern');
    expect(FIELD_SCHEMAS.AnsibleIntegration).toContain('apiToken');
    expect(FIELD_SCHEMAS.HostActionTool).toContain('playbookId');
    expect(FIELD_SCHEMAS.Tenant).toContain('tenants');
    expect(FIELD_SCHEMAS.TenantRegistration).toContain('tenantName');
  });

  it('keeps experimental tools completely untouched with exp_ prefix', () => {
    const expTools = getLogicMonitorTools(false, true).filter(t => isExperimentalTool(t.name));
    expect(expTools.map(t => t.name)).toEqual(['exp_search_logs', 'exp_translate_log_query']);
  });
});
