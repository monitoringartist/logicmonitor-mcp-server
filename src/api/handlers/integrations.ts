import { ToolHandlerMap, ToolHandlerContext } from './shared.js';

export const integrationsToolHandlers: ToolHandlerMap = {
  'get_integration_audit_logs': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getIntegrationAuditLogs({ format: args.format });
  },

  'list_integrations': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listIntegrations({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getIntegration(args.integrationId, {
      fields: args.fields,
    });
  },

  'create_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const integration: any = {
      name: args.name,
      type: args.type,
    };
    if (args.url) integration.url = args.url;
    if (args.extra) integration.extra = args.extra;
    return await client.createIntegration(integration);
  },

  'update_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const integration: any = {};
    if (args.name) integration.name = args.name;
    if (args.url) integration.url = args.url;
    if (args.extra) integration.extra = args.extra;
    return await client.updateIntegration(args.integrationId, integration);
  },

  'delete_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteIntegration(args.integrationId);
  },

  'create_ansible_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.createAnsibleIntegration(args.config || {});
  },

  'get_ansible_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getAnsibleIntegration(args.integrationId, { fields: args.fields });
  },

  'update_ansible_integration': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.updateAnsibleIntegration(args.integrationId, args.config || {});
  },

  'execute_action_tool': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const body: Record<string, unknown> = {
      hostId: args.hostId,
      integrationId: args.integrationId,
      playbookId: args.playbookId,
    };
    if (args.alertId !== undefined) body.alertId = args.alertId;
    if (args.hostAnsiblePlaybookId !== undefined) body.hostAnsiblePlaybookId = args.hostAnsiblePlaybookId;
    if (args.triggerType !== undefined) body.triggerType = args.triggerType;
    return await client.executeActionTool(body);
  },

  'list_resource_action_tools': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listResourceActionTools(args.deviceId, { fields: args.fields });
  },

  'search_action_tool_executions': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const body: Record<string, unknown> = {
      hostId: args.hostId,
      playbookId: args.playbookId,
    };
    if (args.integrationId !== undefined) body.integrationId = args.integrationId;
    if (args.executionId !== undefined) body.executionId = args.executionId;
    if (args.alertId !== undefined) body.alertId = args.alertId;
    if (args.executionStatus !== undefined) body.executionStatus = args.executionStatus;
    if (args.startTime !== undefined) body.startTime = args.startTime;
    if (args.endTime !== undefined) body.endTime = args.endTime;
    return await client.searchActionToolExecutions(body);
  },
};
