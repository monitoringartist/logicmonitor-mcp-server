import { BaseClient, LMResponse, encodePathSegment } from './base-client.js';

export class MiscClient extends BaseClient {
  // Contract / usage info
  async getContractInfo(params?: { fields?: string }) {
    return this.request<LMResponse<any>>('GET', '/usage/contractInfo', undefined, this.cleanParams(params || {}));
  }

  // DNS mappings
  async addDNSMapping(body: any) {
    return this.request<LMResponse<any>>('POST', '/setting/dnsmappings', body);
  }

  // FOCUS Cost & Usage export
  async getFocusCostUsage(params?: {
    feature?: string;
    dimensionKey?: string;
    startTime?: number;
    endTime?: number;
    at?: number;
    metricQualifier?: string;
    usageBreakdownType?: string;
    usageBreakdownUnits?: string;
    sku?: string;
    tenantIds?: string[];
    size?: number;
    offset?: number;
  }) {
    return this.request<LMResponse<any>>('GET', '/usage/focusCostUsage', undefined, this.cleanParams(params || {}));
  }

  // Tenants & Tenant Registrations
  async listTenants(params?: { fields?: string }) {
    return this.request<LMResponse<any>>('GET', '/tenants', undefined, this.cleanParams(params || {}));
  }

  async createTenantRegistration(registration: any) {
    return this.request<LMResponse<any>>('POST', '/setting/tenants/registrations', registration);
  }

  async getTenantRegistration(registrationId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/setting/tenants/registrations/${encodePathSegment(registrationId, 'registrationId')}`,
      undefined,
      this.cleanParams(params || {}),
    );
  }

  async updateTenantRegistration(registrationId: number, registration: any) {
    return this.request<LMResponse<any>>('PUT', `/setting/tenants/registrations/${encodePathSegment(registrationId, 'registrationId')}`, registration);
  }
}
