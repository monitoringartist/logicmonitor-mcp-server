/**
 * LogicMonitor (LM) API Client.
 *
 * Barrel re-export. The implementation now lives in `./client/`, split into a
 * shared `BaseClient` plus per-domain method classes merged in `./client/index.ts`.
 */

export { LogicMonitorClient } from './client/index.js';
export { escapeFilterValue, DEFAULT_JSESSIONID_KEEPALIVE_MINUTES } from './client/base-client.js';
export type { LogicMonitorConfig, LMResponse, LMListResponse, JsessionIdKeepaliveResult } from './client/base-client.js';
export type {
  LogSearchParams,
  LogSearchQueryType,
  TranslateLogQueryParams,
  TranslateLogQueryResponse,
} from './client/experimental.js';
