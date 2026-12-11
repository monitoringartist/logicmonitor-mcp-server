/**
 * Coverage tests for previously under-tested handler branches across devices,
 * diagnostics, topology, job-monitors, logicmodules, eventsources, and shared
 * error classification (`src/api/handlers/shared.ts`).
 */

import { describe, it, expect, jest } from '@jest/globals';
import { LogicMonitorHandlers } from './index.js';
import { createMockClient } from '../fixtures-helpers.js';
import { ErrorCodes, MCPError } from '../../utils/core/error-handler.js';
import { LogicMonitorApiError } from '../../utils/core/lm-error.js';

describe('handler coverage across domains and error branches', () => {
  describe('devices handlers', () => {
    it('dispatches resource property, alert conf, config, netflow, alert, event, discovery, and SDT handlers', async () => {
      const client = createMockClient({
        createDeviceProperty: jest.fn(async () => ({ name: 'env', value: 'prod' })),
        deleteDeviceProperty: jest.fn(async () => ({ deleted: true })),
        getDeviceProperty: jest.fn(async () => ({ name: 'env', value: 'prod' })),
        listDeviceAlertSettings: jest.fn(async () => ({ items: [] })),
        listDeviceInstanceAlertSettings: jest.fn(async () => ({ items: [] })),
        getDeviceInstanceAlertSetting: jest.fn(async () => ({ id: 1 })),
        updateDeviceInstanceAlertSetting: jest.fn(async () => ({ id: 1 })),
        listDeviceInstanceConfigs: jest.fn(async () => ({ items: [] })),
        getDeviceInstanceConfig: jest.fn(async () => ({ id: 'c1' })),
        collectDeviceInstanceConfig: jest.fn(async () => ({ ok: true })),
        listNetflowFlows: jest.fn(async () => ({ items: [] })),
        listNetflowPorts: jest.fn(async () => ({ items: [] })),
        listNetflowEndpoints: jest.fn(async () => ({ items: [] })),
        getDeviceTopTalkersGraph: jest.fn(async () => ({ lines: [] })),
        listDeviceAlerts: jest.fn(async () => ({ items: [] })),
        listDeviceEventSources: jest.fn(async () => ({ items: [] })),
        scheduleDeviceAutoDiscovery: jest.fn(async () => ({ ok: true })),
        listUnmonitoredDevices: jest.fn(async () => ({ items: [] })),
        listDeviceInstances: jest.fn(async () => ({ items: [] })),
        listDeviceSDTs: jest.fn(async () => ({ items: [] })),
      });
      const handlers = new LogicMonitorHandlers(client);

      await handlers.handleToolCall('create_resource_property', { deviceId: 1, name: 'env', value: 'prod' });
      expect(client.createDeviceProperty).toHaveBeenCalledWith(1, 'env', 'prod');

      await handlers.handleToolCall('delete_resource_property', { deviceId: 1, propertyName: 'env' });
      expect(client.deleteDeviceProperty).toHaveBeenCalledWith(1, 'env');

      await handlers.handleToolCall('get_resource_property', { deviceId: 1, propertyName: 'env', fields: 'name,value' });
      expect(client.getDeviceProperty).toHaveBeenCalledWith(1, 'env', { fields: 'name,value' });

      await handlers.handleToolCall('list_resource_alert_confs', { deviceId: 1, size: 10, offset: 0 });
      expect(client.listDeviceAlertSettings).toHaveBeenCalledWith(1, { start: undefined, end: undefined, size: 10, offset: 0 });

      await handlers.handleToolCall('list_instance_alert_confs', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3, size: 5, offset: 0 });
      expect(client.listDeviceInstanceAlertSettings).toHaveBeenCalledWith(1, 2, 3, { size: 5, offset: 0 });

      await handlers.handleToolCall('get_instance_alert_conf', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3, alertSettingId: 4, fields: 'id' });
      expect(client.getDeviceInstanceAlertSetting).toHaveBeenCalledWith(1, 2, 3, 4, { fields: 'id' });

      await handlers.handleToolCall('update_instance_alert_conf', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3, alertSettingId: 4, config: { enableAnomalyAlertGeneration: true } });
      expect(client.updateDeviceInstanceAlertSetting).toHaveBeenCalledWith(1, 2, 3, 4, { enableAnomalyAlertGeneration: true });

      await handlers.handleToolCall('list_resource_instance_configs', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3, size: 10 });
      expect(client.listDeviceInstanceConfigs).toHaveBeenCalledWith(1, 2, 3, { size: 10, offset: undefined, filter: undefined, fields: undefined });

      await handlers.handleToolCall('get_resource_instance_config', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3, configId: 'c1' });
      expect(client.getDeviceInstanceConfig).toHaveBeenCalledWith(1, 2, 3, 'c1', { format: undefined, startEpoch: 0, fields: undefined });

      await handlers.handleToolCall('collect_resource_instance_config', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3 });
      expect(client.collectDeviceInstanceConfig).toHaveBeenCalledWith(1, 2, 3);

      await handlers.handleToolCall('list_resource_netflow_flows', { deviceId: 1, start: 100, end: 200 });
      expect(client.listNetflowFlows).toHaveBeenCalledWith(1, expect.objectContaining({ start: 100, end: 200 }));

      await handlers.handleToolCall('list_resource_netflow_ports', { deviceId: 1, ip: '10.0.0.1' });
      expect(client.listNetflowPorts).toHaveBeenCalledWith(1, expect.objectContaining({ ip: '10.0.0.1' }));

      await handlers.handleToolCall('list_resource_netflow_endpoints', { deviceId: 1, port: 443 });
      expect(client.listNetflowEndpoints).toHaveBeenCalledWith(1, expect.objectContaining({ port: 443 }));

      await handlers.handleToolCall('get_resource_top_talkers_graph', { deviceId: 1, format: 'json' });
      expect(client.getDeviceTopTalkersGraph).toHaveBeenCalledWith(1, expect.objectContaining({ format: 'json' }));

      await handlers.handleToolCall('list_resource_alerts', { deviceId: 1, cleared: false, filter: 'severity:4' });
      expect(client.listDeviceAlerts).toHaveBeenCalledWith(1, expect.objectContaining({ filter: 'severity:4,cleared:false' }));

      await handlers.handleToolCall('list_resource_alerts', { deviceId: 1, cleared: true });
      expect(client.listDeviceAlerts).toHaveBeenCalledWith(1, expect.objectContaining({ filter: 'cleared:true' }));

      await handlers.handleToolCall('list_resource_eventsources', { deviceId: 1 });
      expect(client.listDeviceEventSources).toHaveBeenCalledWith(1);

      await handlers.handleToolCall('schedule_resource_auto_discovery', { deviceId: 1 });
      expect(client.scheduleDeviceAutoDiscovery).toHaveBeenCalledWith(1);

      await handlers.handleToolCall('list_unmonitored_devices', { size: 10 });
      expect(client.listUnmonitoredDevices).toHaveBeenCalledWith(expect.objectContaining({ size: 10 }));

      await handlers.handleToolCall('list_all_resource_instances', { deviceId: 1, size: 10 });
      expect(client.listDeviceInstances).toHaveBeenCalledWith(1, expect.objectContaining({ size: 10 }));

      await handlers.handleToolCall('list_resource_sdts', { deviceId: 1, size: 10 });
      expect(client.listDeviceSDTs).toHaveBeenCalledWith(1, expect.objectContaining({ size: 10 }));
    });
  });

  describe('diagnostics, topology, job-monitors, logicmodules, and eventsources handlers', () => {
    it('dispatches list/get/update/delete/import handlers cleanly', async () => {
      const client = createMockClient({
        listDiagnosticSources: jest.fn(async () => ({ items: [] })),
        getDiagnosticSource: jest.fn(async () => ({ id: 1 })),
        updateDiagnosticSource: jest.fn(async () => ({ id: 1 })),
        deleteDiagnosticSource: jest.fn(async () => ({})),
        importDiagnosticSource: jest.fn(async () => ({ id: 1 })),
        listRemediationSources: jest.fn(async () => ({ items: [] })),
        getRemediationSource: jest.fn(async () => ({ id: 2 })),
        updateRemediationSource: jest.fn(async () => ({ id: 2 })),
        deleteRemediationSource: jest.fn(async () => ({})),
        listTopologySources: jest.fn(async () => ({ items: [] })),
        getTopologySource: jest.fn(async () => ({ id: 3 })),
        deleteTopologySource: jest.fn(async () => ({})),
        listTopologies: jest.fn(async () => ({ items: [] })),
        getTopology: jest.fn(async () => ({ id: 4 })),
        listJobMonitors: jest.fn(async () => ({ items: [] })),
        getJobMonitor: jest.fn(async () => ({ id: 5 })),
        deleteJobMonitor: jest.fn(async () => ({})),
        listAppliesToFunctions: jest.fn(async () => ({ items: [] })),
        getAppliesToFunction: jest.fn(async () => ({ id: 6 })),
        importAppliesToFunction: jest.fn(async () => ({ id: 6 })),
        listOIDs: jest.fn(async () => ({ items: [] })),
        getOID: jest.fn(async () => ({ id: 7 })),
        deleteOID: jest.fn(async () => ({})),
        getLogicModuleMetadata: jest.fn(async () => ({ items: [] })),
        listEventSources: jest.fn(async () => ({ items: [] })),
        getEventSource: jest.fn(async () => ({ id: 8 })),
      });
      const handlers = new LogicMonitorHandlers(client);

      await handlers.handleToolCall('list_diagnosticsources', { size: 10 });
      await handlers.handleToolCall('get_diagnosticsource', { diagnosticSourceId: 1, format: 'json' });
      await handlers.handleToolCall('update_diagnosticsource', { diagnosticSourceId: 1, reason: 'fix', config: { name: 'D' } });
      await handlers.handleToolCall('delete_diagnosticsource', { diagnosticSourceId: 1 });
      await handlers.handleToolCall('import_diagnosticsource', { content: '{}', handleConflict: 'ERROR' });

      await handlers.handleToolCall('list_remediationsources', { size: 10 });
      await handlers.handleToolCall('get_remediationsource', { remediationSourceId: 2 });
      await handlers.handleToolCall('update_remediationsource', { remediationSourceId: 2, reason: 'fix', config: { name: 'R' } });
      await handlers.handleToolCall('delete_remediationsource', { remediationSourceId: 2 });

      await handlers.handleToolCall('list_topologysources', { size: 10 });
      await handlers.handleToolCall('get_topologysource', { topologySourceId: 3 });
      await handlers.handleToolCall('delete_topologysource', { topologySourceId: 3 });
      await handlers.handleToolCall('list_topologies', { size: 10 });
      await handlers.handleToolCall('get_topology', { topologyId: 4 });

      await handlers.handleToolCall('list_job_monitors', { size: 10 });
      await handlers.handleToolCall('get_job_monitor', { jobMonitorId: 5 });
      await handlers.handleToolCall('delete_job_monitor', { jobMonitorId: 5 });

      await handlers.handleToolCall('list_applies_to_functions', { size: 10 });
      await handlers.handleToolCall('get_applies_to_function', { functionId: 6 });
      await handlers.handleToolCall('import_applies_to_function', { content: '{}' });
      await handlers.handleToolCall('list_oids', { size: 10 });
      await handlers.handleToolCall('get_oid', { oidId: 7 });
      await handlers.handleToolCall('delete_oid', { oidId: 7 });
      await handlers.handleToolCall('get_logicmodule_metadata', { fields: 'id' });

      await handlers.handleToolCall('list_eventsources', { size: 10 });
      await handlers.handleToolCall('get_eventsource', { eventSourceId: 8 });

      expect(client.updateDiagnosticSource).toHaveBeenCalledWith(1, { name: 'D' }, { reason: 'fix' });
      expect(client.deleteRemediationSource).toHaveBeenCalledWith(2);
      expect(client.getTopology).toHaveBeenCalledWith(4, { fields: undefined });
      expect(client.deleteJobMonitor).toHaveBeenCalledWith(5);
      expect(client.getLogicModuleMetadata).toHaveBeenCalledWith({ fields: 'id' });
      expect(client.getEventSource).toHaveBeenCalledWith(8, { fields: undefined });
    });
  });

  describe('shared handleToolError HTTP status classification', () => {
    const expectErrorCode = async (
      toolName: string,
      clientMethod: string,
      args: Record<string, unknown>,
      status: number,
      expectedCode: string,
    ) => {
      const client = createMockClient({
        [clientMethod]: jest.fn(async () => {
          throw new LogicMonitorApiError(`API error ${status}`, {
            status,
            errorMessage: `HTTP ${status}`,
            path: '/test',
          });
        }),
      });
      const handlers = new LogicMonitorHandlers(client);
      try {
        await handlers.handleToolCall(toolName, args);
        throw new Error('Expected error');
      } catch (err) {
        expect(err).toBeInstanceOf(MCPError);
        expect((err as MCPError).code).toBe(expectedCode);
      }
    };

    it('maps 401, 403, 404, 429, 400, 500, and network errors to domain-specific MCPError codes', async () => {
      await expectErrorCode('get_resource', 'getDevice', { deviceId: 1 }, 401, ErrorCodes.AUTHENTICATION_FAILED);
      await expectErrorCode('get_resource', 'getDevice', { deviceId: 1 }, 403, ErrorCodes.INSUFFICIENT_PERMISSIONS);
      await expectErrorCode('get_resource', 'getDevice', { deviceId: 1 }, 404, ErrorCodes.DEVICE_NOT_FOUND);
      await expectErrorCode('get_resource_group', 'getDeviceGroup', { groupId: 1 }, 404, ErrorCodes.GROUP_NOT_FOUND);
      await expectErrorCode('get_alert', 'getAlert', { alertId: 'a1' }, 404, ErrorCodes.ALERT_NOT_FOUND);
      await expectErrorCode('get_collector', 'getCollector', { collectorId: 1 }, 404, ErrorCodes.API_REQUEST_FAILED);
      await expectErrorCode('get_collector', 'getCollector', { collectorId: 1 }, 429, ErrorCodes.RATE_LIMIT_EXCEEDED);
      await expectErrorCode('create_resource', 'createDevice', { name: 'h1', displayName: 'h1', preferredCollectorId: 1 }, 400, ErrorCodes.DEVICE_CREATE_FAILED);
      await expectErrorCode('create_resource_group', 'createDeviceGroup', { name: 'g1' }, 400, ErrorCodes.GROUP_CREATE_FAILED);
      await expectErrorCode('update_resource', 'updateDevice', { deviceId: 1 }, 400, ErrorCodes.DEVICE_UPDATE_FAILED);
      await expectErrorCode('update_resource_group', 'updateDeviceGroup', { groupId: 1 }, 400, ErrorCodes.GROUP_UPDATE_FAILED);
      await expectErrorCode('delete_resource', 'deleteDevice', { deviceId: 1 }, 400, ErrorCodes.DEVICE_DELETE_FAILED);
      await expectErrorCode('delete_resource_group', 'deleteDeviceGroup', { groupId: 1 }, 400, ErrorCodes.GROUP_DELETE_FAILED);
      await expectErrorCode('acknowledge_alert', 'acknowledgeAlert', { alertId: 'a1', comment: 'ack' }, 400, ErrorCodes.ALERT_ACK_FAILED);
      await expectErrorCode('add_alert_note', 'addAlertNote', { alertId: 'a1', note: 'n' }, 400, ErrorCodes.ALERT_NOTE_FAILED);
      await expectErrorCode('get_collector', 'getCollector', { collectorId: 1 }, 400, ErrorCodes.INVALID_PARAMETERS);
      await expectErrorCode('get_collector', 'getCollector', { collectorId: 1 }, 503, ErrorCodes.API_REQUEST_FAILED);
      await expectErrorCode('get_collector', 'getCollector', { collectorId: 1 }, 0, ErrorCodes.NETWORK_ERROR);
    });

    it('covers experimental 5xx (non-translate) and fallback experimental status branches in shared.ts', async () => {
      const makeExpHandlers = (status: number) => {
        const client = createMockClient({
          searchLogs: jest.fn(async () => {
            throw new LogicMonitorApiError(`API v4 error ${status}`, {
              status,
              errorMessage: `HTTP ${status}`,
              path: '/log/search',
            });
          }),
        });
        return new LogicMonitorHandlers(client, { enableExperimentalTools: true });
      };

      await expect(
        makeExpHandlers(502).handleToolCall('exp_search_logs', { query: '*' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({ experimental: true, httpStatus: 502 }),
      });

      await expect(
        makeExpHandlers(418).handleToolCall('exp_search_logs', { query: '*' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({ experimental: true, httpStatus: 418 }),
      });

      await expect(
        makeExpHandlers(401).handleToolCall('exp_search_logs', { query: '*' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.AUTHENTICATION_FAILED,
        details: expect.objectContaining({ experimental: true, httpStatus: 401 }),
      });

      await expect(
        makeExpHandlers(403).handleToolCall('exp_search_logs', { query: '*' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INSUFFICIENT_PERMISSIONS,
        details: expect.objectContaining({ experimental: true, httpStatus: 403 }),
      });

      await expect(
        makeExpHandlers(429).handleToolCall('exp_search_logs', { query: '*' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.RATE_LIMIT_EXCEEDED,
        details: expect.objectContaining({ experimental: true, httpStatus: 429 }),
      });
    });
  });

  describe('remaining handler branches for 100% file coverage', () => {
    it('covers fields passthrough, cloud, integrations, escalation, datasources, netscans, opsnotes, property-rules, misc, reports, sdt, services, users, websites, device-groups, collectors, alerts, logsources, instances, and batch devices handlers', async () => {
      const list = { total: 1, items: [{ id: 1, name: 'x' }] };
      const client = createMockClient({
        listAccessGroups: jest.fn(async () => list),
        listAuditLogs: jest.fn(async () => list),
        listConfigSources: jest.fn(async () => list),
        listDashboards: jest.fn(async () => list),
        listDashboardGroups: jest.fn(async () => list),
        listDataSources: jest.fn(async () => list),
        listDataSourceOverviewGraphs: jest.fn(async () => list),
        listDataSourceUpdateReasons: jest.fn(async () => list),
        getAwsExternalId: jest.fn(async () => ({ externalId: 'ext-1' })),
        verifyAwsBillingPermissions: jest.fn(async () => ({ ok: true })),
        testAzureAccount: jest.fn(async () => ({ ok: true })),
        verifyAzureStoragePermissions: jest.fn(async () => ({ ok: true })),
        listIntegrations: jest.fn(async () => list),
        getIntegration: jest.fn(async () => ({ id: 1 })),
        listRecipientGroups: jest.fn(async () => list),
        getRecipientGroup: jest.fn(async () => ({ id: 1 })),
        listNetscans: jest.fn(async () => list),
        getNetscan: jest.fn(async () => ({ id: 1 })),
        listOpsNotes: jest.fn(async () => list),
        getOpsNote: jest.fn(async () => ({ id: 1 })),
        listPropertyRules: jest.fn(async () => list),
        getPropertyRule: jest.fn(async () => ({ id: 1 })),
        getFocusCostUsage: jest.fn(async () => ({ items: [] })),
        listReports: jest.fn(async () => list),
        listReportGroups: jest.fn(async () => list),
        getReportGroup: jest.fn(async () => ({ id: 1 })),
        createReportGroup: jest.fn(async () => ({ id: 1 })),
        updateReportGroup: jest.fn(async () => ({ id: 1 })),
        deleteReportGroup: jest.fn(async () => ({})),
        listSDTs: jest.fn(async () => list),
        getDeviceDataSourceSDTHistory: jest.fn(async () => list),
        getDeviceInstanceSDTHistory: jest.fn(async () => list),
        listServices: jest.fn(async () => list),
        getService: jest.fn(async () => ({ id: 1 })),
        listServiceGroups: jest.fn(async () => list),
        getServiceGroup: jest.fn(async () => ({ id: 1 })),
        listUsers: jest.fn(async () => list),
        listRoles: jest.fn(async () => list),
        listApiTokens: jest.fn(async () => list),
        getExternalApiStats: jest.fn(async () => ({ stats: [] })),
        listAllApiTokens: jest.fn(async () => list),
        listWebsites: jest.fn(async () => list),
        listWebsiteGroups: jest.fn(async () => list),
        listWebsiteProperties: jest.fn(async () => list),
        listWebsiteSDTs: jest.fn(async () => list),
        getWebsiteSDTHistory: jest.fn(async () => list),
        listWebsiteCheckpoints: jest.fn(async () => list),
        listWebsiteAlerts: jest.fn(async () => list),
        listDeviceGroups: jest.fn(async () => list),
        listDeviceGroupProperties: jest.fn(async () => list),
        updateDeviceGroupProperty: jest.fn(async () => ({ name: 'p', value: 'v' })),
        listDeviceGroupDevices: jest.fn(async () => list),
        getDeviceGroupProperty: jest.fn(async () => ({ name: 'p', value: 'v' })),
        listCollectors: jest.fn(async () => list),
        listCollectorGroups: jest.fn(async () => list),
        getCollectorGroup: jest.fn(async () => ({ id: 1 })),
        listCollectorAgentLogLevels: jest.fn(async () => list),
        getCollectorAgentLogLevel: jest.fn(async () => ({ level: 'INFO' })),
        listCollectorUpgradeHistory: jest.fn(async () => list),
        listCollectorLogFiles: jest.fn(async () => list),
        getCollectorLogFile: jest.fn(async () => ({ content: 'log' })),
        getCollectorDownloadToken: jest.fn(async () => ({ token: 'tok' })),
        restartCollector: jest.fn(async () => ({ ok: true })),
        triggerCollectorStatusCheck: jest.fn(async () => ({ ok: true })),
        calculateCollectorSizing: jest.fn(async () => ({ size: 'M' })),
        batchUpdateCollectorAgentLogLevels: jest.fn(async () => ({ ok: true })),
        listCollectorGroupCollectors: jest.fn(async () => list),
        listAlerts: jest.fn(async () => list),
        listAlertRules: jest.fn(async () => list),
        getAlertRule: jest.fn(async () => ({ id: 1 })),
        listActionChains: jest.fn(async () => list),
        getActionChain: jest.fn(async () => ({ id: 1 })),
        listActionRules: jest.fn(async () => list),
        getActionRule: jest.fn(async () => ({ id: 1 })),
        getActionRuleStatus: jest.fn(async () => ({ enabled: true })),
        listLogSources: jest.fn(async () => list),
        getLogSource: jest.fn(async () => ({ id: 1 })),
        listLogAlerts: jest.fn(async () => list),
        getLogAlert: jest.fn(async () => ({ id: 1 })),
        updateLogAlert: jest.fn(async () => ({ id: 1 })),
        deleteLogAlert: jest.fn(async () => ({})),
        getLogQueryGroup: jest.fn(async () => ({ id: 1 })),
        createLogQueryGroup: jest.fn(async () => ({ id: 1 })),
        updateLogQueryGroup: jest.fn(async () => ({ id: 1 })),
        deleteLogQueryGroup: jest.fn(async () => ({})),
        listLogQueryGroupQueries: jest.fn(async () => list),
        listLogPartitions: jest.fn(async () => list),
        getLogPartition: jest.fn(async () => ({ id: 1 })),
        updateLogPartition: jest.fn(async () => ({ id: 1 })),
        deleteLogPartition: jest.fn(async () => ({})),
        listTrackedQueryGroups: jest.fn(async () => list),
        getTrackedQueryGroup: jest.fn(async () => ({ id: 1 })),
        updateTrackedQueryGroup: jest.fn(async () => ({ id: 1 })),
        importLogQueryGroups: jest.fn(async () => ({ imported: 1 })),
        getDeviceDataSourceData: jest.fn(async () => ({ data: [] })),
        listDeviceDataSourceInstanceGroups: jest.fn(async () => list),
        getDeviceDataSourceInstanceGroup: jest.fn(async () => ({ id: 1 })),
        createDeviceDataSourceInstanceGroup: jest.fn(async () => ({ id: 1 })),
        updateDeviceDataSourceInstanceGroup: jest.fn(async () => ({ id: 1 })),
        getDeviceDataSourceInstanceGroupOverviewGraphData: jest.fn(async () => ({ lines: [] })),
        getDeviceDataSourceInstance: jest.fn(async () => ({ id: 1 })),
        listDeviceProperties: jest.fn(async () => list),
        createDevice: jest.fn(async (d: any) => {
          if (d.name === 'fail') throw new Error('create failed');
          return { id: 101, displayName: d.displayName };
        }),
        updateDevice: jest.fn(async (id: number, d: any) => {
          if (id === 999) throw new Error('update failed');
          return { id, displayName: d.displayName || 'updated' };
        }),
        deleteDevice: jest.fn(async (id: number) => {
          if (id === 999) throw new Error('delete failed');
          return {};
        }),
      });
      const handlers = new LogicMonitorHandlers(client);

      // Raw fields passthrough branches
      await handlers.handleToolCall('list_access_groups', { fields: 'id,name' });
      await handlers.handleToolCall('list_audit_logs', { fields: 'id' });
      await handlers.handleToolCall('list_configsources', { fields: 'id,name' });
      await handlers.handleToolCall('list_dashboards', { fields: 'id,name' });
      await handlers.handleToolCall('list_dashboard_groups', { fields: 'id,name' });
      await handlers.handleToolCall('list_datasources', { fields: 'id,name' });
      await handlers.handleToolCall('list_reports', { fields: 'id,name' });
      await handlers.handleToolCall('list_sdts', { fields: 'id' });
      await handlers.handleToolCall('list_users', { fields: 'id,username' });
      await handlers.handleToolCall('list_roles', { fields: 'id,name' });
      await handlers.handleToolCall('list_api_tokens', { userId: 1, fields: 'id' });
      await handlers.handleToolCall('list_all_api_tokens', { fields: 'id' });
      await handlers.handleToolCall('list_all_api_tokens', { size: 10 });
      await handlers.handleToolCall('list_websites', { fields: 'id,name' });
      await handlers.handleToolCall('list_website_groups', { fields: 'id,name' });
      await handlers.handleToolCall('list_resource_groups', { fields: 'id,name' });
      await handlers.handleToolCall('list_collectors', { fields: 'id,hostname' });
      await handlers.handleToolCall('list_resource_properties', { deviceId: 1, fields: 'name,value' });

      // Cloud, integrations, escalation, datasources
      await handlers.handleToolCall('get_aws_external_id', {});
      await handlers.handleToolCall('verify_aws_billing_permissions', { config: { accountId: '1' } });
      await handlers.handleToolCall('test_azure_account', { config: { tenantId: 't' } });
      await handlers.handleToolCall('verify_azure_storage_permissions', { config: { storage: 's' } });
      await handlers.handleToolCall('list_integrations', { size: 10 });
      await handlers.handleToolCall('get_integration', { integrationId: 1 });
      await handlers.handleToolCall('list_recipient_groups', { size: 10 });
      await handlers.handleToolCall('get_recipient_group', { groupId: 1 });
      await handlers.handleToolCall('list_datasource_overview_graphs', { dataSourceId: 1 });
      await handlers.handleToolCall('list_datasource_update_reasons', { dataSourceId: 1 });

      // Netscans, opsnotes, property-rules, misc
      await handlers.handleToolCall('list_netscans', { size: 10 });
      await handlers.handleToolCall('get_netscan', { netscanId: 1 });
      await handlers.handleToolCall('list_opsnotes', { size: 10 });
      await handlers.handleToolCall('get_opsnote', { opsNoteId: 'o1' });
      await handlers.handleToolCall('list_property_rules', { size: 10 });
      await handlers.handleToolCall('get_property_rule', { propertyRuleId: 1 });
      await handlers.handleToolCall('get_focus_cost_usage', { feature: 'metrics', size: 10 });

      // Reports, SDTs, services, users, websites
      await handlers.handleToolCall('list_report_groups', { size: 10 });
      await handlers.handleToolCall('get_report_group', { groupId: 1 });
      await handlers.handleToolCall('create_report_group', { name: 'RG', description: 'desc' });
      await handlers.handleToolCall('update_report_group', { groupId: 1, name: 'RG2', description: 'd2' });
      await handlers.handleToolCall('delete_report_group', { groupId: 1 });
      await handlers.handleToolCall('get_resource_datasource_sdt_history', { deviceId: 1, deviceDataSourceId: 2 });
      await handlers.handleToolCall('get_instance_sdt_history', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3 });
      await handlers.handleToolCall('list_services', { size: 10 });
      await handlers.handleToolCall('get_service', { serviceId: 1 });
      await handlers.handleToolCall('list_service_groups', { size: 10 });
      await handlers.handleToolCall('get_service_group', { groupId: 1 });
      await handlers.handleToolCall('get_external_api_stats', {});
      await handlers.handleToolCall('list_website_properties', { websiteId: 1 });
      await handlers.handleToolCall('list_website_sdts', { websiteId: 1 });
      await handlers.handleToolCall('get_website_sdt_history', { websiteId: 1 });
      await handlers.handleToolCall('list_website_checkpoints', { fields: 'id' });
      await handlers.handleToolCall('list_website_alerts', { websiteId: 1 });

      // Device groups
      await handlers.handleToolCall('list_resource_group_properties', { groupId: 1 });
      await handlers.handleToolCall('update_resource_group_property', { groupId: 1, propertyName: 'env', value: 'prod' });
      await handlers.handleToolCall('list_resource_group_resources', { groupId: 1 });
      await handlers.handleToolCall('get_resource_group_property', { groupId: 1, propertyName: 'env' });

      // Collectors
      await handlers.handleToolCall('list_collector_groups', { size: 10 });
      await handlers.handleToolCall('get_collector_group', { groupId: 1 });
      await handlers.handleToolCall('list_collector_agent_log_levels', { collectorId: 1 });
      await handlers.handleToolCall('get_collector_agent_log_level', { collectorId: 1, component: 'sbproxy' });
      await handlers.handleToolCall('list_collector_upgrade_history', {});
      await handlers.handleToolCall('list_collector_log_files', { collectorId: 1 });
      await handlers.handleToolCall('get_collector_log_file', { collectorId: 1, fileName: 'wrapper.log' });
      await handlers.handleToolCall('get_collector_download_token', { collectorId: 1 });
      await handlers.handleToolCall('restart_collector', { collectorId: 1 });
      await handlers.handleToolCall('trigger_collector_status_check', { collectorId: 1 });
      await handlers.handleToolCall('calculate_collector_sizing', { config: { devices: 100 } });
      await handlers.handleToolCall('batch_update_collector_agent_log_levels', { collectorId: 1, levels: [] });
      await handlers.handleToolCall('list_collector_group_collectors', { groupId: 1 });

      // Alerts
      await handlers.handleToolCall('list_alerts', { query: 'severity:4', filter: 'cleared:false', fields: 'id' });
      await handlers.handleToolCall('list_alert_rules', { size: 10 });
      await handlers.handleToolCall('get_alert_rule', { ruleId: 1 });
      await handlers.handleToolCall('list_action_chains', { size: 10 });
      await handlers.handleToolCall('get_action_chain', { actionChainId: 1 });
      await handlers.handleToolCall('list_action_rules', { size: 10 });
      await handlers.handleToolCall('get_action_rule', { actionRuleId: 1 });
      await handlers.handleToolCall('get_action_rule_status', { actionRuleId: 1 });

      // Logsources & logs
      await handlers.handleToolCall('list_logsources', { size: 10 });
      await handlers.handleToolCall('get_logsource', { logSourceId: 1 });
      await handlers.handleToolCall('list_log_alerts', { size: 10 });
      await handlers.handleToolCall('get_log_alert', { logAlertId: 'la1' });
      await handlers.handleToolCall('update_log_alert', { logAlertId: 'la1', name: 'upd' });
      await handlers.handleToolCall('delete_log_alert', { logAlertId: 'la1' });
      await handlers.handleToolCall('get_log_query_group', { logQueryGroupId: 'lqg1' });
      await handlers.handleToolCall('create_log_query_group', { name: 'g1' });
      await handlers.handleToolCall('update_log_query_group', { logQueryGroupId: 'lqg1', name: 'g2' });
      await handlers.handleToolCall('delete_log_query_group', { logQueryGroupId: 'lqg1' });
      await handlers.handleToolCall('list_log_query_group_queries', { logQueryGroupId: 'lqg1' });
      await handlers.handleToolCall('list_log_partitions', { size: 10 });
      await handlers.handleToolCall('get_log_partition', { logPartitionId: 'lp1' });
      await handlers.handleToolCall('update_log_partition', { logPartitionId: 'lp1', name: 'p2' });
      await handlers.handleToolCall('delete_log_partition', { logPartitionId: 'lp1' });
      await handlers.handleToolCall('list_tracked_query_groups', { size: 10 });
      await handlers.handleToolCall('get_tracked_query_group', { trackedQueryGroupId: 'tqg1' });
      await handlers.handleToolCall('update_tracked_query_group', { trackedQueryGroupId: 'tqg1', name: 't2' });
      await handlers.handleToolCall('import_log_query_groups', { items: [], groupType: 'MY_QUERIES' });

      // Instances
      await handlers.handleToolCall('get_resource_datasource_data', { deviceId: 1, deviceDataSourceId: 2 });
      await handlers.handleToolCall('list_resource_instance_groups', { deviceId: 1, deviceDataSourceId: 2 });
      await handlers.handleToolCall('get_resource_instance_group', { deviceId: 1, deviceDataSourceId: 2, instanceGroupId: 3 });
      await handlers.handleToolCall('create_resource_instance_group', { deviceId: 1, deviceDataSourceId: 2, config: { name: 'ig' } });
      await handlers.handleToolCall('update_resource_instance_group', { deviceId: 1, deviceDataSourceId: 2, instanceGroupId: 3, config: { name: 'ig2' } });
      await handlers.handleToolCall('get_instance_group_overview_graph_data', { deviceId: 1, deviceDataSourceId: 2, instanceGroupId: 3, overviewGraphId: 4 });
      await handlers.handleToolCall('get_resource_instance', { deviceId: 1, deviceDataSourceId: 2, instanceId: 3 });

      // Batch device create/update/delete (including optional fields, failures, and progressCallback rejection handling)
      const failingProgress = jest.fn(async () => {
        throw new Error('progress error ignored');
      });
      const createBatch = await handlers.handleToolCall('create_resource', {
        devices: [
          {
            displayName: 'srv-1',
            name: '10.0.0.1',
            preferredCollectorId: 1,
            hostGroupIds: '1',
            description: 'desc',
            disableAlerting: true,
            customProperties: [{ name: 'env', value: 'prod' }],
          },
          { displayName: 'srv-fail', name: 'fail', preferredCollectorId: 1 },
        ],
        batchOptions: { maxConcurrent: 2, adaptiveConcurrency: false },
      }, failingProgress);
      expect(createBatch.devices).toHaveLength(2);

      const updateBatch = await handlers.handleToolCall('update_resource', {
        devices: [
          { deviceId: 1, displayName: 'srv-1-new', opType: 'replace' },
          { deviceId: 999, displayName: 'srv-fail' },
        ],
      }, failingProgress);
      expect(updateBatch.devices).toHaveLength(2);

      const deleteBatch = await handlers.handleToolCall('delete_resource', {
        deviceIds: [1, 999],
        deleteFromSystem: true,
      }, failingProgress);
      expect(deleteBatch.devices).toHaveLength(2);

      expect(client.getAwsExternalId).toHaveBeenCalledTimes(1);
      expect(client.getFocusCostUsage).toHaveBeenCalledTimes(1);
      expect(client.deleteReportGroup).toHaveBeenCalledWith(1);
      expect(client.listWebsiteSDTs).toHaveBeenCalledTimes(1);
      expect(failingProgress).toHaveBeenCalled();
    });
  });
});
