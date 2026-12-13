/**
 * Experimental LogicMonitor (LM) API Client methods.
 *
 * These methods use unofficial / internal LogicMonitor APIs (such as API v4)
 * that are not officially supported by LogicMonitor and may change or stop
 * working at any time.
 */

import { BaseClient } from './base-client.js';
import { rateLimiter } from '../../utils/core/rate-limiter.js';
import { MCPError, ErrorCodes } from '../../utils/core/error-handler.js';

export type LogSearchQueryType = 'raw' | 'aggregate' | 'graph';

export interface LogSearchParams {
  query?: string;
  startAtMS?: number;
  endAtMS?: number;
  queryType?: LogSearchQueryType;
  perPageCount?: number;
  isAsync?: boolean;
  waitForCompletion?: boolean;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  queryId?: string | null;
  cursor?: string;
  fields?: string[];
  allowSearchUpToPartitionLimit?: boolean;
}

export interface TranslateLogQueryParams {
  query: string;
}

export interface TranslateLogQueryResponse {
  query: string;
  notification?: {
    type?: string;
    message?: string;
    url?: string;
  };
}

export type LogSearchProgressCallback = (progress: number, total: number) => Promise<void>;

/** Epoch threshold matching shared.ts: values below 1e11 are seconds, not ms. */
const EPOCH_MILLIS_THRESHOLD = 1e11;
const DEFAULT_TIME_RANGE_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_PER_PAGE_COUNT = 50;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_MAX_POLL_ATTEMPTS = 30;

function toEpochMillis(value: number): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  return value > 0 && value < EPOCH_MILLIS_THRESHOLD ? Math.floor(value * 1000) : Math.floor(value);
}

export class ExperimentalClient extends BaseClient {
  /**
   * Search LogicMonitor logs via internal REST API v4 (`POST /santaba/rest/log/search`).
   *
   * Supports synchronous and asynchronous queries (`raw`, `aggregate`, `graph`),
   * automatic async polling until `meta.progress >= 1`, manual polling by `queryId`,
   * and cursor-based pagination for raw log queries.
   */
  async searchLogs(
    params: LogSearchParams = {},
    progressCallback?: LogSearchProgressCallback,
  ): Promise<any> {
    const queryType: LogSearchQueryType = params.queryType ?? 'raw';
    if (!['raw', 'aggregate', 'graph'].includes(queryType)) {
      throw new MCPError(
        `Invalid queryType "${queryType}". Must be one of: raw, aggregate, graph.`,
        ErrorCodes.INVALID_PARAMETERS,
        { queryType },
        ['Set queryType to "raw", "aggregate", or "graph"'],
      );
    }

    const perPageCount = params.perPageCount ?? DEFAULT_PER_PAGE_COUNT;
    if (!Number.isFinite(perPageCount) || perPageCount < 1) {
      throw new MCPError(
        `Invalid perPageCount "${perPageCount}". Must be a positive number.`,
        ErrorCodes.INVALID_PARAMETERS,
        { perPageCount },
        ['Provide a positive integer for perPageCount (e.g. 50 or 300)'],
      );
    }

    const hasQueryId = typeof params.queryId === 'string' && params.queryId.trim().length > 0;
    const hasCursor = typeof params.cursor === 'string' && params.cursor.trim().length > 0;
    const effectiveIsAsync = params.isAsync ?? (hasQueryId && !hasCursor ? true : false);
    const waitForCompletion = params.waitForCompletion ?? true;

    const buildFilter = (required: boolean) => {
      const hasAnyFilterInput =
        params.query !== undefined ||
        params.startAtMS !== undefined ||
        params.endAtMS !== undefined;

      if (!required && !hasAnyFilterInput) {
        return undefined;
      }

      const now = Date.now();
      const endAtMS = params.endAtMS !== undefined ? toEpochMillis(params.endAtMS) : now;
      const startAtMS = params.startAtMS !== undefined
        ? toEpochMillis(params.startAtMS)
        : endAtMS - DEFAULT_TIME_RANGE_MS;

      if (!Number.isFinite(startAtMS) || !Number.isFinite(endAtMS) || startAtMS >= endAtMS) {
        throw new MCPError(
          `Invalid time range: startAtMS (${startAtMS}) must be strictly less than endAtMS (${endAtMS}).`,
          ErrorCodes.INVALID_PARAMETERS,
          { startAtMS, endAtMS },
          ['Provide startAtMS and endAtMS as epoch milliseconds with startAtMS < endAtMS'],
        );
      }

      return {
        query: params.query ?? '*',
        range: {
          startAtMS,
          endAtMS,
        },
      };
    };

    let meta: Record<string, unknown>;

    if (hasQueryId && !hasCursor) {
      // Poll an existing async query by queryId
      meta = {
        isAsync: effectiveIsAsync,
        perPageCount: Math.floor(perPageCount),
        queryType,
        queryId: params.queryId!.trim(),
      };
    } else if (hasQueryId && hasCursor) {
      // Cursor-based pagination for an existing query
      const filter = buildFilter(false);
      meta = {
        isAsync: effectiveIsAsync,
        perPageCount: Math.floor(perPageCount),
        queryType,
        queryId: params.queryId!.trim(),
        cursor: params.cursor!.trim(),
        ...(filter ? { filter } : {}),
        ...(params.allowSearchUpToPartitionLimit !== undefined
          ? { allowSearchUpToPartitionLimit: params.allowSearchUpToPartitionLimit }
          : {}),
        ...(params.fields && params.fields.length > 0 ? { fields: params.fields } : {}),
      };
    } else {
      // Start a new log search query
      const filter = buildFilter(true)!;
      meta = {
        isAsync: effectiveIsAsync,
        perPageCount: Math.floor(perPageCount),
        queryId: null,
        queryType,
        filter,
        allowSearchUpToPartitionLimit: params.allowSearchUpToPartitionLimit ?? false,
        ...(params.fields && params.fields.length > 0 ? { fields: params.fields } : {}),
      };
    }

    const validateLogSearchResponse = (res: unknown): Record<string, any> => {
      if (
        !res ||
        typeof res !== 'object' ||
        Array.isArray(res) ||
        !(
          'data' in res ||
          'meta' in res ||
          'logs' in res ||
          'aggregates' in res ||
          'graphs' in res
        )
      ) {
        const receivedKeys =
          res && typeof res === 'object' && !Array.isArray(res)
            ? Object.keys(res as Record<string, unknown>)
            : [];
        throw new MCPError(
          'Unexpected response shape from experimental LogicMonitor API v4 /log/search endpoint (missing expected "data"/"meta" fields). The unofficial API response format may have changed.',
          ErrorCodes.API_REQUEST_FAILED,
          { path: '/log/search', experimental: true, receivedKeys },
          [
            'This is an experimental tool using an unofficial LogicMonitor API v4 endpoint that may change between LogicMonitor releases',
            'Inspect the LogicMonitor portal Network tab for POST /santaba/rest/log/search to check whether the response schema changed',
          ],
        );
      }
      return res as Record<string, any>;
    };

    let response = validateLogSearchResponse(
      await this.requestV4<any>('POST', '/log/search', { meta }),
    );

    if (!effectiveIsAsync || !waitForCompletion) {
      return response;
    }

    const pollIntervalMs = Math.min(
      Math.max(params.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, 50),
      30000,
    );
    const maxPollAttempts = Math.min(
      Math.max(Math.floor(params.maxPollAttempts ?? DEFAULT_MAX_POLL_ATTEMPTS), 1),
      120,
    );

    let progress = response?.meta?.progress;
    const pollQueryId = response?.meta?.queryId ?? (hasQueryId ? params.queryId!.trim() : undefined);

    if (typeof progress === 'number' && progress < 1 && !pollQueryId) {
      throw new MCPError(
        'Async log search returned progress < 1 without a meta.queryId to poll. The unofficial LogicMonitor API v4 /log/search response format may have changed.',
        ErrorCodes.API_REQUEST_FAILED,
        { path: '/log/search', experimental: true, progress, metaKeys: Object.keys(response?.meta || {}) },
        [
          'Try running with isAsync: false for a shorter time range',
          'Check whether LogicMonitor changed the unofficial API v4 /log/search response format',
        ],
      );
    }

    if (progressCallback && typeof progress === 'number') {
      await progressCallback(Math.min(100, Math.max(0, Math.round(progress * 100))), 100);
    }

    for (let attempt = 0; typeof progress === 'number' && progress < 1 && pollQueryId && attempt < maxPollAttempts; attempt++) {
      await rateLimiter.sleep(pollIntervalMs);
      response = validateLogSearchResponse(
        await this.requestV4<any>('POST', '/log/search', {
          meta: {
            isAsync: true,
            perPageCount: Math.floor(perPageCount),
            queryType,
            queryId: pollQueryId,
          },
        }),
      );
      progress = response?.meta?.progress;
      if (progressCallback && typeof progress === 'number') {
        await progressCallback(Math.min(100, Math.max(0, Math.round(progress * 100))), 100);
      }
    }

    return response;
  }

  /**
   * Translate a plain-English natural-language log query into LogicMonitor Query
   * Language (LQL) via the unofficial internal API v4 Log Copilot endpoint
   * (`POST /santaba/rest/log/query/english`).
   *
   * Note: Log Copilot ignores time ranges in the English prompt — pass
   * `startAtMS` and `endAtMS` separately when executing the generated LQL via
   * `searchLogs`.
   */
  async translateLogQuery(
    params: TranslateLogQueryParams,
  ): Promise<TranslateLogQueryResponse> {
    const query = typeof params?.query === 'string' ? params.query.trim() : '';
    if (!query) {
      throw new MCPError(
        'A non-empty natural-language English "query" string is required.',
        ErrorCodes.MISSING_REQUIRED_FIELD,
        { field: 'query' },
        [
          'Provide an English log query, e.g. "Show top 10 hosts with error logs grouped by host"',
        ],
      );
    }

    const response = await this.requestV4<unknown>(
      'POST',
      '/log/query/english',
      { query },
    );

    const record =
      response && typeof response === 'object' && !Array.isArray(response)
        ? (response as Record<string, unknown>)
        : undefined;

    if (!record || typeof record.query !== 'string') {
      const receivedKeys = record ? Object.keys(record) : [];
      throw new MCPError(
        'Unexpected response shape from experimental LogicMonitor API v4 /log/query/english endpoint (missing string "query" field). The unofficial API response format may have changed.',
        ErrorCodes.API_REQUEST_FAILED,
        {
          path: '/log/query/english',
          experimental: true,
          receivedKeys,
          notification: record?.notification,
        },
        [
          'This is an experimental tool using an unofficial LogicMonitor API v4 Log Copilot endpoint that may change between releases',
          'You can write an LQL query directly and execute it with exp_search_logs instead',
        ],
      );
    }

    return record as unknown as TranslateLogQueryResponse;
  }
}
