import { ToolHandlerMap, ToolHandlerContext } from './shared.js';

export const servicesToolHandlers: ToolHandlerMap = {
  'list_services': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listServices({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_service': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getService(args.serviceId, {
      fields: args.fields,
    });
  },

  'create_service': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const service: any = {
      name: args.name,
      type: args.type || 'default',
    };
    if (args.description) service.description = args.description;
    if (args.groupId) service.groupId = args.groupId;
    return await client.createService(service);
  },

  'update_service': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const service: any = {};
    if (args.name) service.name = args.name;
    if (args.description !== undefined) service.description = args.description;
    return await client.updateService(args.serviceId, service);
  },

  'delete_service': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteService(args.serviceId);
  },

  'list_service_groups': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listServiceGroups({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_service_group': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getServiceGroup(args.groupId, {
      fields: args.fields,
    });
  },

  'create_service_group': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const group: any = {
      name: args.name,
    };
    if (args.description) group.description = args.description;
    if (args.parentId) group.parentId = args.parentId;
    return await client.createServiceGroup(group);
  },

  'update_service_group': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    const group: any = {};
    if (args.name) group.name = args.name;
    if (args.description !== undefined) group.description = args.description;
    return await client.updateServiceGroup(args.groupId, group);
  },

  'delete_service_group': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteServiceGroup(args.groupId);
  },

  'list_service_insights_rules': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.listServiceInsightsRules({
      size: args.size,
      offset: args.offset,
      filter: args.filter,
      fields: args.fields,
      autoPaginate: args.autoPaginate,
    });
  },

  'get_service_insights_rule': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getServiceInsightsRule(args.ruleId, { fields: args.fields });
  },

  'create_service_insights_rule': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.createServiceInsightsRule(args.config || {});
  },

  'update_service_insights_rule': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.updateServiceInsightsRule(args.ruleId, args.config || {});
  },

  'delete_service_insights_rule': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.deleteServiceInsightsRule(args.ruleId);
  },

  'get_service_insights_rule_metrics': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getServiceInsightsRuleMetricList(args.ruleId, {
      size: args.size,
      offset: args.offset,
    });
  },

  'get_service_insights_rule_datasources': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getServiceInsightsRuleReferredDatasources(args.ruleId, {
      size: args.size,
      offset: args.offset,
    });
  },

  'get_service_insights_rule_stats': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.getServiceInsightsRuleStats(args.ruleId, {
      size: args.size,
      offset: args.offset,
    });
  },

  'preview_service_insights_rule_group_hierarchy': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.previewServiceInsightsRuleGroupHierarchy(args.config || {});
  },

  'preview_service_insights_rule_member_details': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.previewServiceInsightsRuleMemberDetails(args.config || {}, {
      selectedServiceDisplayName: args.selectedServiceDisplayName,
    });
  },

  'preview_service_insights_rule_member_instances': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.previewServiceInsightsRuleMemberInstances(args.config || {}, {
      selectedServiceDisplayName: args.selectedServiceDisplayName,
    });
  },

  'preview_service_insights_rule_services': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.previewServiceInsightsRuleServices(args.config || {}, {
      ruleId: args.ruleId,
    });
  },
};
