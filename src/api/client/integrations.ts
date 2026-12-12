import { BaseClient, LMResponse, LMListResponse, encodePathSegment } from './base-client.js';

export class IntegrationsClient extends BaseClient {
  // Integration audit logs
  async getIntegrationAuditLogs(params?: { format?: string }) {
    return this.request<LMResponse<any>>('GET', '/setting/integrations/auditlogs', undefined, this.cleanParams(params || {}));
  }

  // Integrations
  async listIntegrations(params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);

    if (autoPaginate) {
      return this.paginateAll<any>('/setting/integrations', cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', '/setting/integrations', undefined, cleanedParams);
  }

  async getIntegration(integrationId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>('GET', `/setting/integrations/${encodePathSegment(integrationId, 'integrationId')}`, undefined, params);
  }

  async createIntegration(integration: any) {
    return this.request<LMResponse<any>>('POST', '/setting/integrations', integration);
  }

  async updateIntegration(integrationId: number, integration: any) {
    return this.request<LMResponse<any>>('PATCH', `/setting/integrations/${encodePathSegment(integrationId, 'integrationId')}`, integration);
  }

  async deleteIntegration(integrationId: number) {
    return this.request<LMResponse<any>>('DELETE', `/setting/integrations/${encodePathSegment(integrationId, 'integrationId')}`);
  }

  // Ansible Playbook Integrations
  async createAnsibleIntegration(integration: any) {
    return this.request<LMResponse<any>>('POST', '/setting/integrations/ansible', integration);
  }

  async getAnsibleIntegration(integrationId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/setting/integrations/ansible/${encodePathSegment(integrationId, 'integrationId')}`,
      undefined,
      this.cleanParams(params || {}),
    );
  }

  async updateAnsibleIntegration(integrationId: number, integration: any) {
    return this.request<LMResponse<any>>('PUT', `/setting/integrations/ansible/${encodePathSegment(integrationId, 'integrationId')}`, integration);
  }

  // Action Tools (Playbooks)
  async executeActionTool(execution: any) {
    return this.request<LMResponse<any>>('POST', '/setting/actiontools/executeManually', execution);
  }

  async listResourceActionTools(deviceId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/setting/actiontools/${encodePathSegment(deviceId, 'deviceId')}`,
      undefined,
      this.cleanParams(params || {}),
    );
  }

  async searchActionToolExecutions(query: any) {
    return this.request<LMResponse<any>>('POST', '/setting/actiontools/search', query);
  }
}
