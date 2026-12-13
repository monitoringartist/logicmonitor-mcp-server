import { BaseClient, LMResponse, LMListResponse, encodePathSegment } from './base-client.js';

export class WebsitesClient extends BaseClient {
  // Websites (Synthetic Monitoring)
  async listWebsites(params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);

    if (autoPaginate) {
      return this.paginateAll<any>('/website/websites', cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', '/website/websites', undefined, cleanedParams);
  }

  async getWebsite(websiteId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>('GET', `/website/websites/${encodePathSegment(websiteId, 'websiteId')}`, undefined, params);
  }

  async createWebsite(website: any) {
    return this.request<LMResponse<any>>('POST', '/website/websites', website);
  }

  async updateWebsite(websiteId: number, website: any) {
    return this.request<LMResponse<any>>('PATCH', `/website/websites/${encodePathSegment(websiteId, 'websiteId')}`, website);
  }

  async deleteWebsite(websiteId: number) {
    return this.request<LMResponse<any>>('DELETE', `/website/websites/${encodePathSegment(websiteId, 'websiteId')}`);
  }

  async getWebsiteCheckpointData(websiteId: number, checkpointId: number, params?: {
    period?: number;
    start?: number;
    end?: number;
    datapoints?: string;
    format?: string;
    aggregate?: string;
  }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/checkpoints/${encodePathSegment(checkpointId, 'checkpointId')}/data`,
      undefined,
      params,
    );
  }

  async getWebsiteGraphData(websiteId: number, checkpointId: number, graphName: string, params?: {
    start?: number;
    end?: number;
    format?: string;
  }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/checkpoints/${encodePathSegment(checkpointId, 'checkpointId')}/graphs/${encodePathSegment(graphName, 'graphName')}/data`,
      undefined,
      params,
    );
  }

  // Website Groups
  async listWebsiteGroups(params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);

    if (autoPaginate) {
      return this.paginateAll<any>('/website/groups', cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', '/website/groups', undefined, cleanedParams);
  }

  async getWebsiteGroup(groupId: number, params?: { fields?: string }) {
    return this.request<LMResponse<any>>('GET', `/website/groups/${encodePathSegment(groupId, 'groupId')}`, undefined, params);
  }

  async createWebsiteGroup(group: any) {
    return this.request<LMResponse<any>>('POST', '/website/groups', group);
  }

  async updateWebsiteGroup(groupId: number, group: any, params?: { opType?: string }) {
    return this.request<LMResponse<any>>(
      'PATCH',
      `/website/groups/${encodePathSegment(groupId, 'groupId')}`,
      group,
      this.cleanParams(params || {}),
    );
  }

  async deleteWebsiteGroup(groupId: number, params?: { deleteChildren?: number }) {
    return this.request<LMResponse<any>>(
      'DELETE',
      `/website/groups/${encodePathSegment(groupId, 'groupId')}`,
      undefined,
      this.cleanParams(params || {}),
    );
  }

  async listWebsiteGroupWebsites(groupId: number, params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/groups/${encodePathSegment(groupId, 'groupId')}/websites`;
    if (autoPaginate) {
      return this.paginateAll<any>(path, cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  async listWebsiteGroupSDTs(groupId: number, params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/groups/${encodePathSegment(groupId, 'groupId')}/sdts`;
    if (autoPaginate) {
      return this.paginateAll<any>(path, cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  async getWebsiteGroupSDTHistory(groupId: number, params?: {
    size?: number;
    offset?: number;
    filter?: string;
    fields?: string;
    autoPaginate?: boolean;
  }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/groups/${encodePathSegment(groupId, 'groupId')}/historysdts`;
    if (autoPaginate) {
      return this.paginateAll<any>(path, cleanedParams);
    }
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  // Website extras
  async getWebsiteSDTHistory(websiteId: number, params?: { size?: number; offset?: number; filter?: string; fields?: string; autoPaginate?: boolean }) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/historysdts`;
    if (autoPaginate) return this.paginateAll<any>(path, cleanedParams);
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  async getWebsiteGraphByName(websiteId: number, graphName: string, params?: { start?: number; end?: number; format?: string }) {
    return this.request<LMResponse<any>>(
      'GET',
      `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/graphs/${encodePathSegment(graphName, 'graphName')}/data`,
      undefined,
      this.cleanParams(params || {}),
    );
  }

  // Website Checkpoints
  async listWebsiteCheckpoints(params?: { fields?: string }) {
    return this.request<LMListResponse<any>>('GET', '/website/smcheckpoints', undefined, params);
  }

  // Website Alerts, Properties, and SDTs
  async listWebsiteAlerts(
    websiteId: number,
    params?: {
      size?: number;
      offset?: number;
      filter?: string;
      fields?: string;
      needMessage?: boolean;
      customColumns?: string;
      autoPaginate?: boolean;
    },
  ) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/alerts`;
    if (autoPaginate) return this.paginateAll<any>(path, cleanedParams);
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  async listWebsiteProperties(
    websiteId: number,
    params?: { size?: number; offset?: number; filter?: string; fields?: string; autoPaginate?: boolean },
  ) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/properties`;
    if (autoPaginate) return this.paginateAll<any>(path, cleanedParams);
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }

  async listWebsiteSDTs(
    websiteId: number,
    params?: { size?: number; offset?: number; filter?: string; fields?: string; autoPaginate?: boolean },
  ) {
    const { autoPaginate = false, ...otherParams } = params || {};
    const cleanedParams = this.cleanParams(otherParams);
    const path = `/website/websites/${encodePathSegment(websiteId, 'websiteId')}/sdts`;
    if (autoPaginate) return this.paginateAll<any>(path, cleanedParams);
    return this.request<LMListResponse<any>>('GET', path, undefined, cleanedParams);
  }
}
