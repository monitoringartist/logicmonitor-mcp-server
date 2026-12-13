import { ToolHandlerMap, ToolHandlerContext } from './shared.js';

export const diagnosticsToolHandlers: ToolHandlerMap = {
  'list_diagnosticsources': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listDiagnosticSources({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getDiagnosticSource(args.diagnosticSourceId, {
      format: args.format,
      fields: args.fields,
    });
  },

  'create_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const { config, ...rest } = args;
    return await client.createDiagnosticSource({ ...rest, ...(config || {}) });
  },

  'update_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const { diagnosticSourceId, reason, config, ...rest } = args;
    return await client.updateDiagnosticSource(diagnosticSourceId, { ...rest, ...(config || {}) }, { reason });
  },

  'delete_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteDiagnosticSource(args.diagnosticSourceId);
  },

  'import_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.importDiagnosticSource(args.content, {
      handleConflict: args.handleConflict,
      fieldsToPreserve: args.fieldsToPreserve,
    });
  },

  'execute_diagnosticsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const body: Record<string, any> = { ...(args.config || {}) };
    if (args.hostId !== undefined && body.hostId === undefined) body.hostId = args.hostId;
    if (args.diagnosticId !== undefined && body.diagnosticId === undefined) body.diagnosticId = args.diagnosticId;
    if (args.hostDiagnosticSourceId !== undefined && body.hostDiagnosticSourceId === undefined) {
      body.hostDiagnosticSourceId = args.hostDiagnosticSourceId;
    }
    if (args.alertId !== undefined && body.alertId === undefined) body.alertId = args.alertId;
    if (args.includeOutput !== undefined && body.includeOutput === undefined) body.includeOutput = args.includeOutput;
    if (args.executionParams !== undefined && body.executionParams === undefined) {
      body.executionParams = args.executionParams;
    }
    return await client.executeDiagnosticSource(body);
  },

  'list_remediationsources': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listRemediationSources({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_remediationsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getRemediationSource(args.remediationSourceId, {
      format: args.format,
      fields: args.fields,
    });
  },

  'create_remediationsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const { config, ...rest } = args;
    return await client.createRemediationSource({ ...rest, ...(config || {}) });
  },

  'update_remediationsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const { remediationSourceId, reason, config, ...rest } = args;
    return await client.updateRemediationSource(remediationSourceId, { ...rest, ...(config || {}) }, { reason });
  },

  'delete_remediationsource': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteRemediationSource(args.remediationSourceId);
  },

  'execute_remediation': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const body: Record<string, any> = { ...(args.config || {}) };
    if (args.hostId !== undefined && body.hostId === undefined) body.hostId = args.hostId;
    if (args.remediationId !== undefined && body.remediationId === undefined) body.remediationId = args.remediationId;
    if (args.hostRemediationSourceId !== undefined && body.hostRemediationSourceId === undefined) {
      body.hostRemediationSourceId = args.hostRemediationSourceId;
    }
    if (args.alertId !== undefined && body.alertId === undefined) body.alertId = args.alertId;
    if (args.includeOutput !== undefined && body.includeOutput === undefined) body.includeOutput = args.includeOutput;
    if (args.executionParams !== undefined && body.executionParams === undefined) {
      body.executionParams = args.executionParams;
    }
    return await client.executeRemediation(body);
  },

  'get_diagnostic_remediation_sources': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getDiagnosticRemediationSources({
      resourceId: args.resourceId,
      alertId: args.alertId,
      moduleType: args.moduleType,
      filter: args.filter,
      sort: args.sort,
      fields: args.fields,
      size: args.size,
      offset: args.offset,
      query: args.query,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_diagnostic_remediation_results': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getDiagnosticRemediationResults({
      hostId: args.resourceId,
      alertId: args.alertId,
      moduleType: args.moduleType,
      diagnosticSourceId: args.diagnosticSourceId,
      diagnosticSourceName: args.diagnosticSourceName,
      remediationSourceId: args.remediationSourceId,
      remediationSourceName: args.remediationSourceName,
      startTimeMs: args.startTimeMs,
      endTimeMs: args.endTimeMs,
      perPageCount: args.perPageCount,
      pageOffsetCount: args.pageOffsetCount,
      cursor: args.cursor,
      remediationCursor: args.remediationCursor,
    });
  },
};
