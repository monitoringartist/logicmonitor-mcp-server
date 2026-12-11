import { Tool } from '@modelcontextprotocol/server';
import { paginationSchema, filterSchema, fieldsSchema } from './common.js';

export const diagnosticsTools: Tool[] = [
  // DiagnosticSources
  {
    name: 'list_diagnosticsources',
    description: 'List DiagnosticSources in LogicMonitor (LM) monitoring. ' +
      '\n\n**What are DiagnosticSources:** LogicModules that gather diagnostic data on demand (e.g., when an alert fires) to aid troubleshooting. ' +
      '\n\n**Related tools:** "get_diagnosticsource", "create_diagnosticsource".',
    annotations: { title: 'List diagnosticsources', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { ...paginationSchema, ...filterSchema, ...fieldsSchema },
      additionalProperties: false,
      required: [],
    },
  },
  {
    name: 'get_diagnosticsource',
    description: 'Get details of a specific DiagnosticSource in LogicMonitor (LM) monitoring. ' +
      '\n\n**Related tools:** "list_diagnosticsources".',
    annotations: { title: 'Get diagnosticsource', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        diagnosticSourceId: { type: 'number', description: 'The DiagnosticSource ID' },
        format: { type: 'string', description: 'Response format (e.g., "file").' },
        ...fieldsSchema,
      },
      additionalProperties: false,
      required: ['diagnosticSourceId'],
    },
  },
  {
    name: 'create_diagnosticsource',
    description: 'Create a DiagnosticSource in LogicMonitor (LM) monitoring. Definition passed via `config`. ' +
      '\n\n**Related tools:** "get_diagnosticsource" (template), "import_diagnosticsource".',
    annotations: { title: 'Create diagnosticsource', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        config: { type: 'object', additionalProperties: true, description: 'The DiagnosticSource definition.' },
      },
      additionalProperties: false,
      required: ['config'],
    },
  },
  {
    name: 'update_diagnosticsource',
    description: 'Update a DiagnosticSource in LogicMonitor (LM) monitoring. Partial update via `config`. ' +
      '\n\n**Parameters:** diagnosticSourceId, `config`, optional reason. ',
    annotations: { title: 'Update diagnosticsource', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        diagnosticSourceId: { type: 'number', description: 'The DiagnosticSource ID to update' },
        reason: { type: 'string', description: 'Optional audit reason.' },
        config: { type: 'object', additionalProperties: true, description: 'Fields to update.' },
      },
      additionalProperties: false,
      required: ['diagnosticSourceId', 'config'],
    },
  },
  {
    name: 'delete_diagnosticsource',
    description: 'Delete a DiagnosticSource from LogicMonitor (LM) monitoring. Cannot be undone. ',
    annotations: { title: 'Delete diagnosticsource', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        diagnosticSourceId: { type: 'number', description: 'The DiagnosticSource ID to delete' },
      },
      additionalProperties: false,
      required: ['diagnosticSourceId'],
    },
  },
  {
    name: 'import_diagnosticsource',
    description: 'Import a DiagnosticSource definition (JSON) into LogicMonitor (LM) monitoring. ',
    annotations: { title: 'Import diagnosticsource', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'The JSON definition content to import.' },
        handleConflict: { type: 'string', description: 'Conflict handling.' },
        fieldsToPreserve: { type: 'string', description: 'Fields to preserve on conflict.' },
      },
      additionalProperties: false,
      required: ['content'],
    },
  },
  {
    name: 'execute_diagnosticsource',
    description: 'Manually trigger a DiagnosticSource module for a host in LogicMonitor (LM) monitoring (`POST /setting/diagnosticsources/executemanually`). ' +
      '\n\n**Parameters (`DiagnosticsSourceExecution`):** ' +
      '\n- `hostId` (required): The host/resource ID to run the diagnostic module against' +
      '\n- `diagnosticId` (required): The DiagnosticSource module ID' +
      '\n- `hostDiagnosticSourceId` (required): The host DiagnosticSource assignment ID' +
      '\n- `alertId` (optional): Associated alert ID' +
      '\n- `includeOutput` (optional): Set `true` to wait for completion and return script `output` in the response (default: `false`)' +
      '\n- `executionParams` (optional): Script execution parameters object' +
      '\n- `config` (optional): Raw `DiagnosticsSourceExecution` request body (merged with top-level parameters). ' +
      '\n\n**Related tools:** "list_diagnosticsources", "get_diagnostic_remediation_sources", "get_diagnostic_remediation_results".',
    annotations: { title: 'Execute diagnosticsource', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        hostId: { type: 'number', description: 'The host/resource ID to run the diagnostic module against.' },
        diagnosticId: { type: 'number', description: 'The DiagnosticSource module ID.' },
        hostDiagnosticSourceId: { type: 'number', description: 'The host DiagnosticSource assignment ID.' },
        alertId: { type: 'string', description: 'Optional alert ID associated with the diagnostic execution.' },
        includeOutput: { type: 'boolean', description: 'When true, the API waits for execution to finish and returns script output in the response (default: false).' },
        executionParams: { type: 'object', additionalProperties: true, description: 'Optional script execution parameters.' },
        config: { type: 'object', additionalProperties: true, description: 'Optional raw DiagnosticsSourceExecution request body (merged with top-level parameters).' },
      },
      additionalProperties: false,
      required: [],
    },
  },

  // RemediationSources
  {
    name: 'list_remediationsources',
    description: 'List RemediationSources in LogicMonitor (LM) monitoring. ' +
      '\n\n**What are RemediationSources:** LogicModules that run automated remediation actions (scripts) in response to alerts. ' +
      '\n\n**Related tools:** "get_remediationsource", "execute_remediation".',
    annotations: { title: 'List remediationsources', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { ...paginationSchema, ...filterSchema, ...fieldsSchema },
      additionalProperties: false,
      required: [],
    },
  },
  {
    name: 'get_remediationsource',
    description: 'Get details of a specific RemediationSource in LogicMonitor (LM) monitoring. ',
    annotations: { title: 'Get remediationsource', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        remediationSourceId: { type: 'number', description: 'The RemediationSource ID' },
        format: { type: 'string', description: 'Response format (e.g., "file").' },
        ...fieldsSchema,
      },
      additionalProperties: false,
      required: ['remediationSourceId'],
    },
  },
  {
    name: 'create_remediationsource',
    description: 'Create a RemediationSource in LogicMonitor (LM) monitoring. Definition via `config`. ',
    annotations: { title: 'Create remediationsource', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        config: { type: 'object', additionalProperties: true, description: 'The RemediationSource definition.' },
      },
      additionalProperties: false,
      required: ['config'],
    },
  },
  {
    name: 'update_remediationsource',
    description: 'Update a RemediationSource in LogicMonitor (LM) monitoring. Partial update via `config`. Optional reason. ',
    annotations: { title: 'Update remediationsource', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        remediationSourceId: { type: 'number', description: 'The RemediationSource ID to update' },
        reason: { type: 'string', description: 'Optional audit reason.' },
        config: { type: 'object', additionalProperties: true, description: 'Fields to update.' },
      },
      additionalProperties: false,
      required: ['remediationSourceId', 'config'],
    },
  },
  {
    name: 'delete_remediationsource',
    description: 'Delete a RemediationSource from LogicMonitor (LM) monitoring. Cannot be undone. ',
    annotations: { title: 'Delete remediationsource', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        remediationSourceId: { type: 'number', description: 'The RemediationSource ID to delete' },
      },
      additionalProperties: false,
      required: ['remediationSourceId'],
    },
  },
  {
    name: 'execute_remediation',
    description: 'Manually trigger a RemediationSource module for a host in LogicMonitor (LM) monitoring (`POST /setting/remediationsources/executemanually`). ' +
      '\n\n**⚠️ WARNING:** This runs a remediation script/action against a target — verify the target before executing. ' +
      '\n\n**Parameters (`RemediationSourceExecution`):** ' +
      '\n- `hostId` (required): The host/resource ID to run the remediation module against' +
      '\n- `remediationId` (required): The RemediationSource module ID' +
      '\n- `hostRemediationSourceId` (required): The host RemediationSource assignment ID' +
      '\n- `alertId` (optional): Associated alert ID' +
      '\n- `includeOutput` (optional): Set `true` to wait for completion and return script `output` in the response (default: `false`)' +
      '\n- `executionParams` (optional): Script execution parameters object' +
      '\n- `config` (optional): Raw `RemediationSourceExecution` request body (merged with top-level parameters). ' +
      '\n\n**Related tools:** "list_remediationsources", "get_diagnostic_remediation_sources", "get_diagnostic_remediation_results".',
    annotations: { title: 'Execute remediation', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        hostId: { type: 'number', description: 'The host/resource ID to run the remediation module against.' },
        remediationId: { type: 'number', description: 'The RemediationSource module ID.' },
        hostRemediationSourceId: { type: 'number', description: 'The host RemediationSource assignment ID.' },
        alertId: { type: 'string', description: 'Optional alert ID associated with the remediation execution.' },
        includeOutput: { type: 'boolean', description: 'When true, the API waits for execution to finish and returns script output in the response (default: false).' },
        executionParams: { type: 'object', additionalProperties: true, description: 'Optional script execution parameters.' },
        config: { type: 'object', additionalProperties: true, description: 'Optional raw RemediationSourceExecution request body (merged with top-level parameters).' },
      },
      additionalProperties: false,
      required: [],
    },
  },

  // Diagnostic Remediation
  {
    name: 'get_diagnostic_remediation_sources',
    description: 'List assigned diagnostic and remediation exchange modules applicable to a resource or alert in LogicMonitor (LM) (`GET /setting/diagnosticRemediation/list`). ' +
      '\n\n**Returns:** id, type, name, description, appliesTo, group, and actionRules. ' +
      '\n\n**Parameters:** Supply `resourceId` or `alertId` (optional `moduleType`). Supports standard v3 list params: `filter` (e.g. `name~Playbook`), `sort`, `fields`, `size`, `offset`, `query`.',
    annotations: { title: 'Get diagnostic remediation sources', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        resourceId: { type: 'number', description: 'The resource/device ID.' },
        alertId: { type: 'string', description: 'The alert ID.' },
        moduleType: { type: 'string', description: 'Optional module type filter (e.g., "diagnostic" or "remediation").' },
        query: { type: 'string', description: 'Optional search query string.' },
        sort: { type: 'string', description: 'Optional sort expression.' },
        ...paginationSchema,
        ...filterSchema,
        ...fieldsSchema,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_diagnostic_remediation_results',
    description: 'Get diagnostic and remediation execution results in LogicMonitor (LM) (`GET /setting/diagnosticRemediation/executionResults`). ' +
      '\n\n**Required:** Provide exactly one of `resourceId` (mapped to `hostId`, the device/host ID) or `alertId`. ' +
      '\n\n**Optional:** `moduleType` (`diagnostic`, `remediation`, or `both`, default when omitted). ' +
      'For an alert: set both `startTimeMs` and `endTimeMs` (epoch milliseconds) for history in that window; otherwise returns latest in the alert window. ' +
      'For a device: without both times returns at most one latest row; with both times returns paged history (module ID or name required per side). Cursors are not supported when `moduleType` is `both`.',
    annotations: { title: 'Get diagnostic remediation results', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        resourceId: { type: 'number', description: 'The resource/device (host) ID (mapped to hostId). Provide exactly one of resourceId or alertId.' },
        alertId: { type: 'string', description: 'The alert ID. Provide exactly one of resourceId or alertId.' },
        moduleType: { type: 'string', description: 'Optional module type: "diagnostic", "remediation", or "both" (default when omitted).' },
        diagnosticSourceId: { type: 'number', description: 'Optional DiagnosticSource module ID to filter results.' },
        diagnosticSourceName: { type: 'string', description: 'Optional DiagnosticSource module name to filter results.' },
        remediationSourceId: { type: 'number', description: 'Optional RemediationSource module ID to filter results.' },
        remediationSourceName: { type: 'string', description: 'Optional RemediationSource module name to filter results.' },
        startTimeMs: { type: 'number', description: 'Optional start time in epoch milliseconds (use together with endTimeMs for history).' },
        endTimeMs: { type: 'number', description: 'Optional end time in epoch milliseconds (use together with startTimeMs for history).' },
        perPageCount: { type: 'number', description: 'Optional number of results per page.' },
        pageOffsetCount: { type: 'number', description: 'Optional page offset count.' },
        cursor: { type: 'string', description: 'Optional pagination cursor (not supported when moduleType is "both").' },
        remediationCursor: { type: 'string', description: 'Optional remediation pagination cursor (not supported when moduleType is "both").' },
      },
      additionalProperties: false,
    },
  },

];
