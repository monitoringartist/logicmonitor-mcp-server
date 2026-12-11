import { Tool } from '@modelcontextprotocol/server';
import { fieldsSchema } from './common.js';

export const miscTools: Tool[] = [
  // Contract / usage info
  {
    name: 'get_contract_info',
    description: 'Get contract and usage information for the LogicMonitor (LM) portal.',
    annotations: { title: 'Get contract info', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { ...fieldsSchema },
      additionalProperties: false,
    },
  },

  // DNS mappings
  {
    name: 'add_dns_mapping',
    description: 'Add a DNS mapping in LogicMonitor (LM). Provide the mapping payload via "config".',
    annotations: { title: 'Add DNS mapping', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { config: { type: 'object', additionalProperties: true, description: 'DNS mapping payload.' } },
      additionalProperties: false,
      required: ['config'],
    },
  },
  {
    name: 'get_focus_cost_usage',
    description: 'Get FOCUS v1.3 Cost and Usage shaped usage export from LogicMonitor (LM).',
    annotations: { title: 'Get FOCUS cost usage', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        feature: { type: 'string', description: 'Optional feature filter' },
        dimensionKey: { type: 'string', description: 'Optional dimension key' },
        startTime: { type: 'number', description: 'Optional start time (epoch)' },
        endTime: { type: 'number', description: 'Optional end time (epoch)' },
        at: { type: 'number', description: 'Optional point-in-time timestamp' },
        metricQualifier: { type: 'string', description: 'Optional metric qualifier' },
        usageBreakdownType: { type: 'string', description: 'Optional usage breakdown type' },
        usageBreakdownUnits: { type: 'string', description: 'Optional usage breakdown units' },
        sku: { type: 'string', description: 'Optional SKU filter' },
        tenantIds: { type: 'array', items: { type: 'string' }, description: 'Optional list of tenant IDs' },
        size: { type: 'number', description: 'Number of results per page' },
        offset: { type: 'number', description: 'Starting offset for pagination' },
      },
      additionalProperties: false,
    },
  },

  // Tenants & Tenant Registrations
  {
    name: 'list_tenants',
    description: 'List tenants in the LogicMonitor (LM) portal (`GET /tenants`).',
    annotations: { title: 'List tenants', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { ...fieldsSchema },
      additionalProperties: false,
    },
  },
  {
    name: 'create_tenant_registration',
    description: 'Create a tenant registration in LogicMonitor (LM) (`POST /setting/tenants/registrations`).',
    annotations: { title: 'Create tenant registration', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        tenantName: { type: 'string', description: 'The tenant name (required on create; read-only after create).' },
        description: { type: 'string', description: 'Optional tenant registration description.' },
      },
      additionalProperties: false,
      required: ['tenantName'],
    },
  },
  {
    name: 'get_tenant_registration',
    description: 'Get a tenant registration by ID in LogicMonitor (LM) (`GET /setting/tenants/registrations/{id}`).',
    annotations: { title: 'Get tenant registration', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        registrationId: { type: 'number', description: 'The tenant registration ID.' },
        ...fieldsSchema,
      },
      additionalProperties: false,
      required: ['registrationId'],
    },
  },
  {
    name: 'update_tenant_registration',
    description: 'Update a tenant registration by ID in LogicMonitor (LM) (`PUT /setting/tenants/registrations/{id}`).',
    annotations: { title: 'Update tenant registration', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        registrationId: { type: 'number', description: 'The tenant registration ID.' },
        tenantName: { type: 'string', description: 'The tenant name.' },
        description: { type: 'string', description: 'Optional updated tenant registration description.' },
      },
      additionalProperties: false,
      required: ['registrationId', 'tenantName'],
    },
  },

];
