/**
 * Tests for LogicMonitor MCP Tools
 */

import { describe, it, expect } from '@jest/globals';
import { getLogicMonitorTools } from './tools.js';
import { ScopeManager } from '../utils/core/scope-manager.js';

describe('getLogicMonitorTools', () => {
  describe('All Tools', () => {
    it('should return all tools when onlyReadOnly is false', () => {
      const tools = getLogicMonitorTools(false);

      expect(tools).toBeDefined();
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.length).toBeGreaterThan(0);
    });

    it('should return all tools when onlyReadOnly is not specified', () => {
      const tools = getLogicMonitorTools();

      expect(tools).toBeDefined();
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.length).toBeGreaterThan(0);
    });

    it('should include both read-only and write tools', () => {
      const tools = getLogicMonitorTools(false);

      const hasReadOnly = tools.some(tool => tool.annotations?.readOnlyHint === true);
      const hasWrite = tools.some(tool => tool.annotations?.readOnlyHint === false);

      expect(hasReadOnly).toBe(true);
      expect(hasWrite).toBe(true);
    });
  });

  describe('Read-Only Tools', () => {
    it('should return only read-only tools when onlyReadOnly is true', () => {
      const tools = getLogicMonitorTools(true);

      expect(tools).toBeDefined();
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.length).toBeGreaterThan(0);

      // All tools should have readOnlyHint: true
      tools.forEach(tool => {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      });
    });

    it('should exclude write tools when filtering by read-only', () => {
      const allTools = getLogicMonitorTools(false);
      const readOnlyTools = getLogicMonitorTools(true);

      expect(readOnlyTools.length).toBeLessThan(allTools.length);
    });

    it('should not include create/update/delete tools in read-only mode', () => {
      const readOnlyTools = getLogicMonitorTools(true);

      const toolNames = readOnlyTools.map(tool => tool.name);

      // These tools should not be in read-only mode
      expect(toolNames).not.toContain('create_resource');
      expect(toolNames).not.toContain('update_resource');
      expect(toolNames).not.toContain('delete_resource');
      expect(toolNames).not.toContain('create_resource_group');
      expect(toolNames).not.toContain('update_resource_group');
      expect(toolNames).not.toContain('delete_resource_group');
    });

    it('should include list/get tools in read-only mode', () => {
      const readOnlyTools = getLogicMonitorTools(true);

      const toolNames = readOnlyTools.map(tool => tool.name);

      // These tools should be in read-only mode
      expect(toolNames).toContain('list_resources');
      expect(toolNames).toContain('get_resource');
      expect(toolNames).toContain('list_alerts');
      expect(toolNames).toContain('get_alert');
      expect(toolNames).toContain('list_collectors');
      expect(toolNames).toContain('get_collector');
    });
  });

  describe('Tool Structure', () => {
    it('should have valid tool structure for all tools', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        // Each tool must have a name
        expect(tool.name).toBeDefined();
        expect(typeof tool.name).toBe('string');
        expect(tool.name.length).toBeGreaterThan(0);

        // Each tool must have a description
        expect(tool.description).toBeDefined();
        expect(typeof tool.description).toBe('string');

        // Each tool should have inputSchema
        expect(tool.inputSchema).toBeDefined();
        expect(tool.inputSchema.type).toBe('object');

        // Each tool should have annotations
        expect(tool.annotations).toBeDefined();
        expect(tool.annotations?.readOnlyHint).toBeDefined();
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
      });
    });

    it('should declare every MCP annotation hint on all tools', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        expect(typeof tool.annotations?.title).toBe('string');
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
        expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
        expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
      });
    });

    it('should keep annotation hints consistent with the tool verb', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        const a = tool.annotations!;
        if (a.readOnlyHint) {
          expect({ name: tool.name, destructiveHint: a.destructiveHint, idempotentHint: a.idempotentHint })
            .toEqual({ name: tool.name, destructiveHint: false, idempotentHint: true });
        }
        if (/^(delete|update)_/.test(tool.name)) {
          expect({ name: tool.name, destructiveHint: a.destructiveHint, idempotentHint: a.idempotentHint })
            .toEqual({ name: tool.name, destructiveHint: true, idempotentHint: true });
        }
        if (/^(create|import)_/.test(tool.name)) {
          expect({ name: tool.name, destructiveHint: a.destructiveHint, idempotentHint: a.idempotentHint })
            .toEqual({ name: tool.name, destructiveHint: false, idempotentHint: false });
        }
      });
    });

    it('should mark only tools that reach outside LM as open-world', () => {
      const openWorld = getLogicMonitorTools(false)
        .filter(tool => tool.annotations?.openWorldHint)
        .map(tool => tool.name)
        .sort();

      expect(openWorld).toEqual([
        'discover_azure_subscriptions',
        'execute_action_tool',
        'execute_debug_command',
        'execute_diagnosticsource',
        'execute_remediation',
        'test_aws_account',
        'test_azure_account',
        'test_gcp_account',
        'test_saas_account',
        'verify_aws_billing_permissions',
        'verify_azure_storage_permissions',
      ]);
    });

    it('should have unique tool names', () => {
      const tools = getLogicMonitorTools(false);
      const names = tools.map(tool => tool.name);
      const uniqueNames = new Set(names);

      expect(uniqueNames.size).toBe(names.length);
    });

    it('should have valid inputSchema with properties', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        expect(tool.inputSchema).toBeDefined();
        expect(tool.inputSchema.type).toBe('object');

        if (tool.inputSchema.required && tool.inputSchema.required.length > 0) {
          // If there are required fields, they must be in properties
          const properties = tool.inputSchema.properties || {};
          tool.inputSchema.required.forEach(requiredField => {
            expect(properties).toHaveProperty(requiredField);
          });
        }
      });
    });

    it('should have additionalProperties set to false', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        // All tools should have additionalProperties: false for strict validation
        expect(tool.inputSchema.additionalProperties).toBe(false);
      });
    });

    it('should declare items for every array-typed schema node', () => {
      const tools = getLogicMonitorTools(false);

      // MCP clients reject `{ type: 'array' }` without an `items` definition.
      // Recursively assert that every array node (at any nesting depth) has items.
      const findArraysMissingItems = (node: unknown, path: string): string[] => {
        if (!node || typeof node !== 'object') {
          return [];
        }
        const offenders: string[] = [];
        const schema = node as Record<string, unknown>;

        if (schema.type === 'array' && schema.items === undefined) {
          offenders.push(path);
        }

        const properties = schema.properties as Record<string, unknown> | undefined;
        if (properties) {
          for (const [key, value] of Object.entries(properties)) {
            offenders.push(...findArraysMissingItems(value, `${path}.${key}`));
          }
        }
        if (schema.items) {
          offenders.push(...findArraysMissingItems(schema.items, `${path}.items`));
        }

        return offenders;
      };

      const offenders = tools.flatMap(tool =>
        findArraysMissingItems(tool.inputSchema, tool.name),
      );

      expect(offenders).toEqual([]);
    });
  });

  describe('Specific Tool Categories', () => {
    describe('Device Management Tools', () => {
      it('should include device management tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_resources');
        expect(toolNames).toContain('get_resource');
        expect(toolNames).toContain('create_resource');
        expect(toolNames).toContain('update_resource');
        expect(toolNames).toContain('delete_resource');
      });

      it('should have correct read-only hints for device tools', () => {
        const tools = getLogicMonitorTools(false);

        const listTool = tools.find(t => t.name === 'list_resources');
        const getTool = tools.find(t => t.name === 'get_resource');
        const createTool = tools.find(t => t.name === 'create_resource');
        const updateTool = tools.find(t => t.name === 'update_resource');
        const deleteTool = tools.find(t => t.name === 'delete_resource');

        expect(listTool?.annotations?.readOnlyHint).toBe(true);
        expect(getTool?.annotations?.readOnlyHint).toBe(true);
        expect(createTool?.annotations?.readOnlyHint).toBe(false);
        expect(updateTool?.annotations?.readOnlyHint).toBe(false);
        expect(deleteTool?.annotations?.readOnlyHint).toBe(false);
      });
    });

    describe('Alert Management Tools', () => {
      it('should include alert management tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_alerts');
        expect(toolNames).toContain('get_alert');
        expect(toolNames).toContain('acknowledge_alert');
        expect(toolNames).toContain('add_alert_note');
      });

      it('should have correct read-only hints for alert tools', () => {
        const tools = getLogicMonitorTools(false);

        const listTool = tools.find(t => t.name === 'list_alerts');
        const getTool = tools.find(t => t.name === 'get_alert');
        const ackTool = tools.find(t => t.name === 'acknowledge_alert');

        expect(listTool?.annotations?.readOnlyHint).toBe(true);
        expect(getTool?.annotations?.readOnlyHint).toBe(true);
        expect(ackTool?.annotations?.readOnlyHint).toBe(false);
      });
    });

    describe('Dashboard Tools', () => {
      it('should include dashboard tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_dashboards');
        expect(toolNames).toContain('get_dashboard');
        expect(toolNames).toContain('create_dashboard');
        expect(toolNames).toContain('update_dashboard');
        expect(toolNames).toContain('delete_dashboard');
      });
    });

    describe('Cost Optimization Tools', () => {
      it('should include cost optimization recommendation tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_cost_recommendations');
        expect(toolNames).toContain('get_cost_recommendation');
        expect(toolNames).toContain('list_cost_recommendation_categories');
      });

      it('should mark all cost optimization tools as read-only', () => {
        const tools = getLogicMonitorTools(false);
        const costTools = tools.filter(t => t.name.startsWith('list_cost_recommendation') ||
          t.name.startsWith('get_cost_recommendation'));

        expect(costTools).toHaveLength(3);
        costTools.forEach(tool => {
          expect(tool.annotations?.readOnlyHint).toBe(true);
        });
      });

      it('should require id for get_cost_recommendation', () => {
        const tools = getLogicMonitorTools(false);
        const getTool = tools.find(t => t.name === 'get_cost_recommendation');

        expect(getTool?.inputSchema.required).toContain('id');
      });
    });

    describe('Widget Tools', () => {
      it('should include all widget tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_widgets');
        expect(toolNames).toContain('list_dashboard_widgets');
        expect(toolNames).toContain('get_widget');
        expect(toolNames).toContain('get_widget_data');
        expect(toolNames).toContain('create_widget');
        expect(toolNames).toContain('update_widget');
        expect(toolNames).toContain('delete_widget');
      });

      it('should have correct read-only hints for widget tools', () => {
        const tools = getLogicMonitorTools(false);

        const readOnly = ['list_widgets', 'list_dashboard_widgets', 'get_widget', 'get_widget_data'];
        const write = ['create_widget', 'update_widget', 'delete_widget'];

        readOnly.forEach(name => {
          expect(tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(true);
        });
        write.forEach(name => {
          expect(tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(false);
        });
      });

      it('should require the expected identifiers', () => {
        const tools = getLogicMonitorTools(false);

        expect(tools.find(t => t.name === 'list_dashboard_widgets')?.inputSchema.required)
          .toContain('dashboardId');
        expect(tools.find(t => t.name === 'get_widget')?.inputSchema.required)
          .toContain('widgetId');
        expect(tools.find(t => t.name === 'create_widget')?.inputSchema.required)
          .toEqual(expect.arrayContaining(['dashboardId', 'name', 'type']));
        expect(tools.find(t => t.name === 'delete_widget')?.inputSchema.required)
          .toContain('widgetId');
      });
    });

    describe('Collector Tools', () => {
      it('should include collector tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_collectors');
        expect(toolNames).toContain('get_collector');
      });

      it('should mark collector tools as read-only', () => {
        const tools = getLogicMonitorTools(false);

        const listTool = tools.find(t => t.name === 'list_collectors');
        const getTool = tools.find(t => t.name === 'get_collector');

        expect(listTool?.annotations?.readOnlyHint).toBe(true);
        expect(getTool?.annotations?.readOnlyHint).toBe(true);
      });

      it('should include collector management tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('create_collector');
        expect(toolNames).toContain('update_collector');
        expect(toolNames).toContain('delete_collector');
        expect(toolNames).toContain('get_collector_installer');
        expect(toolNames).toContain('acknowledge_collector_down_alert');
      });

      it('should set correct read-only hints for collector management tools', () => {
        const tools = getLogicMonitorTools(false);

        // get_collector_installer is read-only (returns a URL, no mutation)
        expect(tools.find(t => t.name === 'get_collector_installer')?.annotations?.readOnlyHint).toBe(true);

        ['create_collector', 'update_collector', 'delete_collector', 'acknowledge_collector_down_alert']
          .forEach(name => {
            expect(tools.find(t => t.name === name)?.annotations?.readOnlyHint).toBe(false);
          });
      });

      it('should require expected identifiers for collector management tools', () => {
        const tools = getLogicMonitorTools(false);

        expect(tools.find(t => t.name === 'update_collector')?.inputSchema.required)
          .toContain('collectorId');
        expect(tools.find(t => t.name === 'delete_collector')?.inputSchema.required)
          .toContain('collectorId');
        expect(tools.find(t => t.name === 'get_collector_installer')?.inputSchema.required)
          .toEqual(expect.arrayContaining(['collectorId', 'osAndArch']));
        expect(tools.find(t => t.name === 'acknowledge_collector_down_alert')?.inputSchema.required)
          .toContain('collectorId');
      });
    });

    describe('List Tools with Query Parameter', () => {
      it('should have query parameter in list tools', () => {
        const tools = getLogicMonitorTools(false);

        const listResources = tools.find(t => t.name === 'list_resources');
        const listAlerts = tools.find(t => t.name === 'list_alerts');
        const listAuditLogs = tools.find(t => t.name === 'list_audit_logs');

        expect(listResources?.inputSchema?.properties).toHaveProperty('query');
        expect(listAlerts?.inputSchema?.properties).toHaveProperty('query');
        expect(listAuditLogs?.inputSchema?.properties).toHaveProperty('query');
      });

      it('should mark list tools as read-only', () => {
        const tools = getLogicMonitorTools(false);

        const listResources = tools.find(t => t.name === 'list_resources');
        const listAlerts = tools.find(t => t.name === 'list_alerts');

        expect(listResources?.annotations?.readOnlyHint).toBe(true);
        expect(listAlerts?.annotations?.readOnlyHint).toBe(true);
      });
    });

    describe('SDT Tools', () => {
      it('should include SDT tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_sdts');
        expect(toolNames).toContain('get_sdt');
        expect(toolNames).toContain('create_resource_sdt');
        expect(toolNames).toContain('delete_sdt');
      });

      it('should have correct read-only hints for SDT tools', () => {
        const tools = getLogicMonitorTools(false);

        const listTool = tools.find(t => t.name === 'list_sdts');
        const getTool = tools.find(t => t.name === 'get_sdt');
        const createTool = tools.find(t => t.name === 'create_resource_sdt');
        const deleteTool = tools.find(t => t.name === 'delete_sdt');

        expect(listTool?.annotations?.readOnlyHint).toBe(true);
        expect(getTool?.annotations?.readOnlyHint).toBe(true);
        expect(createTool?.annotations?.readOnlyHint).toBe(false);
        expect(deleteTool?.annotations?.readOnlyHint).toBe(false);
      });
    });

    describe('User and Role Tools', () => {
      it('should include user and role tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_users');
        expect(toolNames).toContain('get_user');
        expect(toolNames).toContain('list_roles');
        expect(toolNames).toContain('get_role');
      });

      it('should mark user/role tools as read-only', () => {
        const tools = getLogicMonitorTools(false);

        const listUsers = tools.find(t => t.name === 'list_users');
        const getUser = tools.find(t => t.name === 'get_user');
        const listRoles = tools.find(t => t.name === 'list_roles');
        const getRole = tools.find(t => t.name === 'get_role');

        expect(listUsers?.annotations?.readOnlyHint).toBe(true);
        expect(getUser?.annotations?.readOnlyHint).toBe(true);
        expect(listRoles?.annotations?.readOnlyHint).toBe(true);
        expect(getRole?.annotations?.readOnlyHint).toBe(true);
      });
    });

    describe('Website Tools', () => {
      it('should include website tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_websites');
        expect(toolNames).toContain('get_website');
        expect(toolNames).toContain('create_website');
        expect(toolNames).toContain('update_website');
        expect(toolNames).toContain('delete_website');
      });

      it('should include website data tools as read-only', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('get_website_checkpoint_data');
        expect(toolNames).toContain('get_website_graph_data');

        expect(tools.find(t => t.name === 'get_website_checkpoint_data')?.annotations?.readOnlyHint).toBe(true);
        expect(tools.find(t => t.name === 'get_website_graph_data')?.annotations?.readOnlyHint).toBe(true);
      });

      it('should require expected identifiers for website data tools', () => {
        const tools = getLogicMonitorTools(false);

        expect(tools.find(t => t.name === 'get_website_checkpoint_data')?.inputSchema.required)
          .toEqual(expect.arrayContaining(['websiteId', 'checkpointId']));
        expect(tools.find(t => t.name === 'get_website_graph_data')?.inputSchema.required)
          .toEqual(expect.arrayContaining(['websiteId', 'checkpointId', 'graphName']));
      });
    });

    describe('Link Tools', () => {
      it('should include link generation tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('link_dashboard');
        expect(toolNames).toContain('link_resource');
        expect(toolNames).toContain('link_alert');
        expect(toolNames).toContain('link_website');
      });

      it('should mark link tools as read-only', () => {
        const tools = getLogicMonitorTools(false);

        const dashboardLink = tools.find(t => t.name === 'link_dashboard');
        const resourceLink = tools.find(t => t.name === 'link_resource');
        const alertLink = tools.find(t => t.name === 'link_alert');
        const websiteLink = tools.find(t => t.name === 'link_website');

        expect(dashboardLink?.annotations?.readOnlyHint).toBe(true);
        expect(resourceLink?.annotations?.readOnlyHint).toBe(true);
        expect(alertLink?.annotations?.readOnlyHint).toBe(true);
        expect(websiteLink?.annotations?.readOnlyHint).toBe(true);
      });
    });

    describe('DataSource Tools', () => {
      it('should include datasource tools', () => {
        const tools = getLogicMonitorTools(false);
        const toolNames = tools.map(t => t.name);

        expect(toolNames).toContain('list_datasources');
        expect(toolNames).toContain('get_datasource');
        expect(toolNames).toContain('list_resource_instances');
        expect(toolNames).toContain('get_resource_instance_data');
      });

      it('should mark datasource query tools as read-only', () => {
        const tools = getLogicMonitorTools(false);

        const listDS = tools.find(t => t.name === 'list_datasources');
        const getDS = tools.find(t => t.name === 'get_datasource');
        const listInstances = tools.find(t => t.name === 'list_resource_instances');
        const getData = tools.find(t => t.name === 'get_resource_instance_data');

        expect(listDS?.annotations?.readOnlyHint).toBe(true);
        expect(getDS?.annotations?.readOnlyHint).toBe(true);
        expect(listInstances?.annotations?.readOnlyHint).toBe(true);
        expect(getData?.annotations?.readOnlyHint).toBe(true);
      });

      it('should document get_resource_instance_data start/end as epoch seconds', () => {
        const tools = getLogicMonitorTools(false);
        const getData = tools.find(t => t.name === 'get_resource_instance_data');
        const props = getData?.inputSchema.properties as Record<string, { description?: string }>;

        // LM's /data endpoint reads start/end as seconds. Describing them as
        // milliseconds led every LLM caller to send Date.now(), which LM
        // rejects with 400 "Start time must be before current time".
        expect(getData?.description).toMatch(/epoch seconds/);
        expect(getData?.description).not.toMatch(/Date\.now\(\)-3600000/);
        expect(getData?.description).toMatch(/Math\.floor\(Date\.now\(\)\/1000\)/);
        expect(getData?.description).toMatch(/start time must be before current time/);
        expect(props.start.description).toMatch(/epoch seconds/);
        expect(props.start.description).toMatch(/start time must be before current time/);
        expect(props.end.description).toMatch(/epoch seconds/);
        expect(props.start.description).not.toMatch(/\(epoch milliseconds\)/);
        expect(props.end.description).not.toMatch(/\(epoch milliseconds\)/);
      });
    });
  });

  describe('Tool Descriptions', () => {
    it('should have non-empty descriptions for all tools', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        expect(tool.description).toBeDefined();
        expect(typeof tool.description).toBe('string');
        expect(tool.description!.length).toBeGreaterThan(10);
      });
    });

    it('should mention LogicMonitor or LM in most descriptions', () => {
      const tools = getLogicMonitorTools(false);

      // Count how many tools mention LogicMonitor or LM
      const toolsWithLM = tools.filter(tool => {
        const desc = tool.description?.toLowerCase() || '';
        return desc.includes('logicmonitor') || desc.includes('lm');
      });

      // At least 80% of tools should mention LogicMonitor or LM
      const percentage = (toolsWithLM.length / tools.length) * 100;
      expect(percentage).toBeGreaterThanOrEqual(80);
    });
  });

  describe('Input Schema Properties', () => {
    it('should have pagination parameters for list tools', () => {
      const tools = getLogicMonitorTools(false);
      const listTools = tools.filter(t => t.name.startsWith('list_'));

      listTools.forEach(tool => {
        const properties = tool.inputSchema.properties || {};

        // Most list tools should have pagination
        // (a device's applied eventsources is a small fixed list with no pagination)
        const paginationExempt = [
          'list_website_checkpoints',
          'list_resource_eventsources',
          'list_collector_agent_log_levels',
          'list_collector_upgrade_history',
          'list_collector_log_files',
          'list_collector_group_collectors',
          'list_otel_metric_names',
          'list_otel_metric_labels',
          'list_otel_metric_label_values',
          'list_resource_action_tools',
          'list_tenants',
        ];
        if (!paginationExempt.includes(tool.name)) {
          expect(properties).toHaveProperty('size');
          expect(properties).toHaveProperty('offset');
        }
      });
    });

    it('should have filter parameter for list tools', () => {
      const tools = getLogicMonitorTools(false);
      const listTools = tools.filter(t => t.name.startsWith('list_'));

      listTools.forEach(tool => {
        const properties = tool.inputSchema.properties || {};

        // Most list tools should have filter (some exceptions exist).
        // Device/instance alert-setting and applied-eventsource endpoints
        // do not support a filter parameter in the LM API.
        const filterExempt = [
          'list_website_checkpoints',
          'list_collector_versions',
          'list_resource_alert_confs',
          'list_instance_alert_confs',
          'list_resource_eventsources',
          'list_collector_agent_log_levels',
          'list_collector_upgrade_history',
          'list_collector_log_files',
          'list_collector_group_collectors',
          'list_otel_metric_names',
          'list_otel_metric_labels',
          'list_otel_metric_label_values',
          'list_resource_action_tools',
          'list_tenants',
        ];
        if (!filterExempt.includes(tool.name)) {
          expect(properties).toHaveProperty('filter');
        }
      });
    });

    it('should have ID parameter for get/update/delete tools', () => {
      const tools = getLogicMonitorTools(false);
      const idTools = tools.filter(t =>
        t.name.startsWith('get_') ||
        t.name.startsWith('update_') ||
        t.name.startsWith('delete_'),
      );

      // Count tools that have ID parameters
      const toolsWithId = idTools.filter(tool => {
        const required = tool.inputSchema.required || [];
        const properties = tool.inputSchema.properties || {};

        // Should have at least one ID parameter in required or properties
        return required.some(r =>
          r.toLowerCase().includes('id'),
        ) || Object.keys(properties).some(p =>
          p.toLowerCase().includes('id'),
        );
      });

      // Most get/update/delete tools should have an ID parameter
      const percentage = (toolsWithId.length / idTools.length) * 100;
      expect(percentage).toBeGreaterThanOrEqual(90);
    });

    it('should have required parameters for create tools', () => {
      const tools = getLogicMonitorTools(false);
      const createTools = tools.filter(t => t.name.startsWith('create_'));

      createTools.forEach(tool => {
        // Create tools should typically have required fields
        if (tool.inputSchema.required) {
          expect(tool.inputSchema.required.length).toBeGreaterThanOrEqual(1);
        }
      });
    });
  });

  describe('Annotations', () => {
    it('should have title annotation for all tools', () => {
      const tools = getLogicMonitorTools(false);

      tools.forEach(tool => {
        expect(tool.annotations?.title).toBeDefined();
        expect(typeof tool.annotations?.title).toBe('string');
      });
    });
  });

  // Guards the read-only mode boundary. getLogicMonitorTools(true) filters on
  // readOnlyHint === true, so a missing or incorrect hint would either leak a
  // mutating tool into read-only mode or hide a safe tool. These assertions make
  // any such drift fail loudly.
  describe('Read-Only Annotation Coverage', () => {
    it('should have a strictly boolean readOnlyHint on every tool', () => {
      const tools = getLogicMonitorTools(false);

      const offenders = tools.filter(
        tool => tool.annotations?.readOnlyHint !== true && tool.annotations?.readOnlyHint !== false,
      );

      expect(offenders.map(t => t.name)).toEqual([]);
    });

    it('should partition every tool into exactly read-only or write (no gaps, no overlap)', () => {
      const allTools = getLogicMonitorTools(false);
      const readOnlyCount = allTools.filter(t => t.annotations?.readOnlyHint === true).length;
      const writeCount = allTools.filter(t => t.annotations?.readOnlyHint === false).length;

      expect(readOnlyCount + writeCount).toBe(allTools.length);
    });

    it('should return exactly the read-only tools from getLogicMonitorTools(true)', () => {
      const allTools = getLogicMonitorTools(false);
      const readOnlyTools = getLogicMonitorTools(true);

      const expectedNames = allTools
        .filter(t => t.annotations?.readOnlyHint === true)
        .map(t => t.name)
        .sort();
      const actualNames = readOnlyTools.map(t => t.name).sort();

      expect(actualNames).toEqual(expectedNames);
      // Defense in depth: nothing in the read-only set may be a write tool.
      readOnlyTools.forEach(tool => {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      });
    });

    it('should never mark a mutating-verb tool as read-only', () => {
      const tools = getLogicMonitorTools(false);
      // Prefixes whose operations always modify state in the LM API.
      const mutatingPrefixes = [
        'acknowledge_', 'add_', 'clone_', 'collect_', 'create_', 'delete_',
        'escalate_', 'execute_', 'import_', 'log_', 'map_', 'move_',
        'schedule_', 'set_', 'update_',
      ];

      const leaked = tools.filter(
        tool => mutatingPrefixes.some(p => tool.name.startsWith(p)) && tool.annotations?.readOnlyHint === true,
      );

      expect(leaked.map(t => t.name)).toEqual([]);
    });

    it('should always mark pure read tools (list_/get_) as read-only', () => {
      const tools = getLogicMonitorTools(false);

      const misflagged = tools.filter(
        tool => (tool.name.startsWith('list_') || tool.name.startsWith('get_')) && tool.annotations?.readOnlyHint !== true,
      );

      expect(misflagged.map(t => t.name)).toEqual([]);
    });
  });

  describe('Tool Count', () => {
    it('should have a reasonable number of tools', () => {
      const allTools = getLogicMonitorTools(false);

      // Should have at least 50 tools (comprehensive API coverage)
      expect(allTools.length).toBeGreaterThanOrEqual(50);

      // Should have fewer than 450 tools (reasonable upper bound; full OpenAPI v3 ~411 operations)
      expect(allTools.length).toBeLessThan(450);
    });

    it('should have at least 30% read-only tools', () => {
      const allTools = getLogicMonitorTools(false);
      const readOnlyTools = getLogicMonitorTools(true);

      const readOnlyPercentage = (readOnlyTools.length / allTools.length) * 100;

      expect(readOnlyPercentage).toBeGreaterThanOrEqual(30);
    });
  });

  describe('Batch Operation Support', () => {
    it('should have batch parameters in create_resource tool', () => {
      const tools = getLogicMonitorTools(false);
      const createResource = tools.find(t => t.name === 'create_resource');

      expect(createResource).toBeDefined();
      const properties = createResource?.inputSchema.properties || {};

      // Should support batch operations
      expect(properties).toHaveProperty('devices');
      expect(properties).toHaveProperty('batchOptions');
    });

    it('should have batch parameters in update_resource tool', () => {
      const tools = getLogicMonitorTools(false);
      const updateResource = tools.find(t => t.name === 'update_resource');

      expect(updateResource).toBeDefined();
      const properties = updateResource?.inputSchema.properties || {};

      // Should support batch operations
      expect(properties).toHaveProperty('devices');
      expect(properties).toHaveProperty('batchOptions');
    });

    it('should have batch parameters in delete_resource tool', () => {
      const tools = getLogicMonitorTools(false);
      const deleteResource = tools.find(t => t.name === 'delete_resource');

      expect(deleteResource).toBeDefined();
      const properties = deleteResource?.inputSchema.properties || {};

      // Should support batch operations
      expect(properties).toHaveProperty('deviceIds');
      expect(properties).toHaveProperty('batchOptions');
    });
  });

  describe('Field Selection Support', () => {
    it('should support fields parameter in list tools', () => {
      const tools = getLogicMonitorTools(false);
      const listTools = tools.filter(t => t.name.startsWith('list_'));

      listTools.forEach(tool => {
        const properties = tool.inputSchema.properties || {};

        // Most list tools should support fields parameter
        const listFieldsExempt = [
          'list_website_checkpoints',
          'list_collector_agent_log_levels',
          'list_collector_upgrade_history',
          'list_collector_log_files',
          'list_collector_group_collectors',
          'list_otel_metric_names',
          'list_otel_metric_labels',
          'list_otel_metric_label_values',
        ];
        if (!listFieldsExempt.includes(tool.name)) {
          expect(properties).toHaveProperty('fields');
        }
      });
    });

    it('should support fields parameter in get tools', () => {
      const tools = getLogicMonitorTools(false);
      const getTools = tools.filter(t => t.name.startsWith('get_'));

      getTools.forEach(tool => {
        const properties = tool.inputSchema.properties || {};

        // Most get tools should support fields parameter.
        // Data-rendering / action endpoints (instance data, topology, widget data,
        // collector installer URL, website checkpoint/graph data) accept other
        // params (time range / format) instead of field selection.
        const fieldsExempt = [
          'get_resource_instance_data',
          'get_topology',
          'get_widget_data',
          'get_collector_installer',
          'get_website_checkpoint_data',
          'get_website_graph_data',
          'get_instance_graph_data',
          'get_resource_datasource_data',
          'get_instance_group_overview_graph_data',
          'get_resource_top_talkers_graph',
          'get_resources_delta_id',
          'get_resources_delta',
          'get_datasource_overview_graph',
          'get_debug_command_result',
          'get_report_task_result',
          'get_collector_agent_log_level',
          'get_collector_events',
          'get_collector_status_check',
          'get_instance_graph_data_by_id',
          'get_aws_account_id',
          'get_aws_external_id',
          'get_website_graph_by_name',
          'get_diagnostic_remediation_results',
          'get_integration_audit_logs',
          'get_resource_group_cluster_alert_conf',
          'get_collector_log_file',
          'get_collector_download_token',
          'get_action_rule_status',
          'get_focus_cost_usage',
          'get_service_insights_rule_metrics',
          'get_service_insights_rule_datasources',
          'get_service_insights_rule_stats',
        ];
        if (!fieldsExempt.includes(tool.name)) {
          expect(properties).toHaveProperty('fields');
        }
      });
    });

    it('should require a write or admin scope for every write tool', () => {
      const writeTools = getLogicMonitorTools(false).filter(
        tool => tool.annotations?.readOnlyHint === false,
      );
      expect(writeTools.length).toBeGreaterThan(0);

      for (const tool of writeTools) {
        const requiredScopes = ScopeManager.getToolScopes(tool.name);
        const hasWriteOrAdmin = requiredScopes.some(scope => ScopeManager.isWriteScope(scope));
        expect({ tool: tool.name, requiredScopes, hasWriteOrAdmin }).toEqual({
          tool: tool.name,
          requiredScopes,
          hasWriteOrAdmin: true,
        });
      }
    });
  });
});

