/**
 * LogicMonitor (LM) API Client - shared base.
 *
 * Holds the authenticated request/pagination machinery shared by every domain
 * client. Domain method groups live in sibling files and are merged onto
 * `LogicMonitorClient` in `./index.ts`.
 * Documentation: https://www.logicmonitor.com/swagger-ui-master/api-v3/dist/
 */

import { rateLimiter } from '../../utils/core/rate-limiter.js';
import { formatLogicMonitorFilter } from '../../utils/helpers/filters.js';
import { LogicMonitorApiError } from '../../utils/core/lm-error.js';
import { MCPError, ErrorCodes } from '../../utils/core/error-handler.js';
import { sanitizeBodyForLogging, sanitizeUrlForLogging } from '../../servers/logger.js';
import {
  PortalV4SessionManager,
  DEFAULT_JSESSIONID_KEEPALIVE_MINUTES,
  type JsessionIdKeepaliveResult,
  type PortalV4Session,
} from './portal-v4-session.js';

export {
  DEFAULT_JSESSIONID_KEEPALIVE_MINUTES,
  type JsessionIdKeepaliveResult,
};

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

/**
 * Validate and URL-encode a single LogicMonitor API path segment.
 *
 * Prevents path traversal (`..`, `.`), segment injection (`/`, `\`),
 * query/fragment injection (`?`, `#`), and control characters even when
 * callers pass untrusted runtime JSON values.
 */
export function encodePathSegment(value: string | number, paramName: string = 'parameter'): string {
  if (
    value === undefined ||
    value === null ||
    (typeof value !== 'string' && typeof value !== 'number') ||
    (typeof value === 'number' && !Number.isFinite(value))
  ) {
    throw new MCPError(
      `Invalid ${paramName}: must be a non-empty string or finite number.`,
      ErrorCodes.INVALID_PARAMETERS,
      { paramName },
      [`Provide a valid ${paramName}`],
    );
  }

  const raw = String(value);
  if (
    raw.length === 0 ||
    raw === '.' ||
    raw === '..' ||
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('?') ||
    raw.includes('#') ||
    CONTROL_CHARS_RE.test(raw)
  ) {
    throw new MCPError(
      `Invalid ${paramName}: contains disallowed path characters.`,
      ErrorCodes.INVALID_PARAMETERS,
      { paramName },
      [`Provide a valid single-segment ${paramName} without slashes, "..", "?", or "#"`],
    );
  }

  return encodeURIComponent(raw);
}

/**
 * Validate a LogicMonitor API path and resolve it against `baseUrl`, ensuring
 * it cannot traverse outside `/santaba/rest/`, switch origin, or inject query/fragment parts.
 */
export function assertSafeApiPath(path: string, baseUrl: string, portalOrigin: string): URL {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.includes('?') ||
    path.includes('#') ||
    path.includes('\\') ||
    CONTROL_CHARS_RE.test(path)
  ) {
    throw new MCPError(
      'Invalid LogicMonitor API path.',
      ErrorCodes.INVALID_PARAMETERS,
      { reason: 'invalid_path_characters' },
      ['Verify all resource IDs and path parameters are valid'],
    );
  }

  const segments = path.split('/').slice(1);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      throw new MCPError(
        'Invalid LogicMonitor API path: path traversal is not allowed.',
        ErrorCodes.INVALID_PARAMETERS,
        { reason: 'path_traversal' },
        ['Verify all resource IDs and path parameters are valid'],
      );
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new MCPError(
        'Invalid LogicMonitor API path: malformed percent-encoding.',
        ErrorCodes.INVALID_PARAMETERS,
        { reason: 'malformed_encoding' },
        ['Verify all resource IDs and path parameters are valid'],
      );
    }
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      CONTROL_CHARS_RE.test(decoded)
    ) {
      throw new MCPError(
        'Invalid LogicMonitor API path: encoded path traversal or separator is not allowed.',
        ErrorCodes.INVALID_PARAMETERS,
        { reason: 'encoded_path_traversal' },
        ['Verify all resource IDs and path parameters are valid'],
      );
    }
  }

  const url = new URL(`${baseUrl}${path}`);
  if (
    url.origin !== portalOrigin ||
    !url.pathname.startsWith('/santaba/rest/') ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new MCPError(
      'Invalid LogicMonitor API path: resolved URL escapes the LogicMonitor REST API scope.',
      ErrorCodes.INVALID_PARAMETERS,
      { reason: 'url_scope_violation' },
      ['Verify all resource IDs and path parameters are valid'],
    );
  }

  return url;
}

/** Valid LogicMonitor portal subdomain (single DNS label, 1-63 chars). */
export const LM_COMPANY_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

/** Returns true if `company` is a valid LogicMonitor subdomain label. */
export function isValidLmCompany(company: string): boolean {
  const trimmed = company.trim();
  return trimmed.length > 0 && trimmed.length <= 63 && LM_COMPANY_PATTERN.test(trimmed);
}

function resolveDefaultUserAgent(): string {
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
}

export const DEFAULT_USER_AGENT = resolveDefaultUserAgent();

export interface LogicMonitorConfig {
  company: string;
  bearerToken: string;
  /**
   * Optional local LogicMonitor portal username (non-SSO, non-2FA).
   * Required only for experimental tools that use internal API v4 (e.g. exp_search_logs)
   * when `jsessionId` is not provided.
   */
  username?: string;
  /**
   * Optional local LogicMonitor portal password (non-SSO, non-2FA).
   * Required only for experimental tools that use internal API v4 (e.g. exp_search_logs)
   * when `jsessionId` is not provided.
   */
  password?: string;
  /**
   * Optional authenticated LogicMonitor portal JSESSIONID cookie value.
   * Required only for experimental tools that use internal API v4 (e.g. exp_search_logs),
   * especially for SSO/2FA accounts or when reusing an active browser session.
   */
  jsessionId?: string;
  timeout?: number; // Request timeout in milliseconds (default: 30000)
  /**
   * Maximum number of automatic retries for rate-limited (HTTP 429) responses.
   * The initial attempt is not counted, so `maxRetries: 3` performs up to 4 total
   * requests. Set to 0 to disable retrying. Default: 3.
   */
  maxRetries?: number;
  /**
   * Maximum number of items fetched by `autoPaginate: true` to prevent unbounded
   * loops and multi-megabyte payloads from overflowing LLM context windows.
   * Default: 5000 (or `LM_MAX_PAGINATE_ITEMS` env var).
   */
  maxPaginateItems?: number;
  logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, requestId?: string) => void;
}

/**
 * Escape special characters in filter values according to LogicMonitor API requirements
 * Special characters that need escaping: ( ) : , ~ " \
 * Note: Asterisk (*) is NOT escaped as it's used for wildcards in search patterns
 */
export function escapeFilterValue(value: string): string {
  // Escape special characters with backslash
  // These characters have special meaning in LogicMonitor filter syntax
  // We exclude * from escaping as it's commonly used for wildcard searches
  return value.replace(/([(),:~"\\])/g, '\\$1');
}

// LogicMonitor API v3 returns single resource responses directly (not wrapped)
export type LMResponse<T> = T;

// LogicMonitor API v3 returns list responses with this structure
export interface LMListResponse<T> {
  total: number;
  items: T[];
  searchId?: string;
  isMin?: boolean;
  truncated?: boolean;
}

/**
 * Shape of a parsed LogicMonitor API JSON response body.
 *
 * The API returns either a resource/list payload or an error envelope. This
 * captures the envelope fields the client actually inspects (status + error
 * details, list `total`/`items`); the index signature keeps access to
 * resource-specific fields ergonomic while still being far safer than `any`.
 * The typed result is cast to the caller's `T` on return.
 */
export interface LMApiResponseBody {
  status?: number;
  errmsg?: string;
  errorMessage?: string;
  errorCode?: number;
  errorDetail?: string | Record<string, unknown> | null;
  data?: unknown;
  total?: number;
  items?: unknown[];
  [key: string]: unknown;
}

export const DEFAULT_MAX_PAGINATE_ITEMS = 5000;

export class BaseClient {
  protected company: string;
  protected portalOrigin: string;
  protected baseUrl: string;
  protected bearerToken: string;
  protected portalUsername?: string;
  protected portalPassword?: string;
  protected portalJsessionId?: string;
  protected userAgent: string;
  protected v4SessionManager: PortalV4SessionManager;
  protected timeout: number;
  protected maxRetries: number;
  protected maxPaginateItems: number;
  protected logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, requestId?: string) => void;

  constructor(config: LogicMonitorConfig) {
    const company = config.company?.trim() ?? '';
    if (!isValidLmCompany(company)) {
      throw new Error(
        `Invalid LogicMonitor company subdomain "${config.company}". Must be a single DNS label matching /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i (1-63 characters, letters/digits/hyphens only; e.g. "mycompany", not a full URL).`,
      );
    }
    this.company = company;
    this.portalOrigin = `https://${this.company}.logicmonitor.com`;
    this.baseUrl = `${this.portalOrigin}/santaba/rest`;
    this.bearerToken = config.bearerToken;
    this.portalUsername = config.username?.trim() || undefined;
    this.portalPassword = config.password || undefined;
    this.portalJsessionId = config.jsessionId?.trim().replace(/^JSESSIONID=/i, '') || undefined;
    this.userAgent = DEFAULT_USER_AGENT;
    this.timeout = config.timeout || 120000; // Default 120 seconds
    // Default to 3 retries; allow explicit 0 to disable.
    this.maxRetries = config.maxRetries ?? 3;
    const envMaxItems = process.env.LM_MAX_PAGINATE_ITEMS
      ? parseInt(process.env.LM_MAX_PAGINATE_ITEMS, 10)
      : undefined;
    this.maxPaginateItems =
      config.maxPaginateItems ??
      (envMaxItems && Number.isFinite(envMaxItems) && envMaxItems > 0 ? envMaxItems : DEFAULT_MAX_PAGINATE_ITEMS);
    this.logger = config.logger;
    this.v4SessionManager = new PortalV4SessionManager({
      company: this.company,
      portalOrigin: this.portalOrigin,
      baseUrl: this.baseUrl,
      username: this.portalUsername,
      password: this.portalPassword,
      jsessionId: this.portalJsessionId,
      userAgent: this.userAgent,
      timeout: this.timeout,
      maxRetries: this.maxRetries,
      parseResponseBody: (response) => this.parseResponseBody(response),
      logger: this.logger,
    });
  }

  /**
   * Safely parse a fetch Response body as JSON, falling back to an empty object
   * on 204/empty bodies or `{ errmsg: rawText }` when an upstream proxy/WAF
   * returns non-JSON content (e.g. an HTML 502/503 error page).
   */
  protected async parseResponseBody(response: Response): Promise<LMApiResponseBody> {
    const rawText = await response.text();
    if (rawText.trim().length === 0) {
      return {};
    }
    try {
      return JSON.parse(rawText) as LMApiResponseBody;
    } catch {
      return {
        errmsg: rawText || response.statusText,
      };
    }
  }

  /**
   * Clean and format request parameters
   * - Handles fields="*" by omitting it
   * - Formats filter strings automatically
   */
  protected cleanParams(params?: Record<string, any>): Record<string, any> {
    if (!params) return {};

    const { fields, filter, ...otherParams } = params;
    return {
      ...otherParams,
      ...(fields && fields !== '*' ? { fields } : {}),
      ...(filter ? { filter: formatLogicMonitorFilter(filter) } : {}),
    };
  }

  /**
   * Make an authenticated HTTP request to LogicMonitor API
   */
  protected async request<T>(
    method: string,
    path: string,
    body?: unknown,
    params?: Record<string, string | number | boolean>,
  ): Promise<T> {
    const url = assertSafeApiPath(path, this.baseUrl, this.portalOrigin);

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          // URLSearchParams.append() automatically does URL encoding
          // No special handling needed - standard encoding works for filters
          url.searchParams.append(key, String(value));
        }
      });
    }

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${this.bearerToken}`,
      'Accept': 'application/json',
      'X-Version': '3',
    };

    // Only add Content-Type header if there's a body
    if (body) {
      headers['Content-Type'] = 'application/json';
    }

    const serializedBody = body ? JSON.stringify(body) : undefined;

    // Log API request (once; retries are logged separately below)
    const startTime = Date.now();
    this.logger?.('debug', 'LM API Request', {
      method,
      path,
      url: sanitizeUrlForLogging(url),
      params,
      timeout: this.timeout,
      headers: {
        ...(headers['Content-Type'] ? { 'Content-Type': headers['Content-Type'] } : {}),
        'Accept': headers['Accept'],
        'X-Version': headers['X-Version'],
        'Authorization': headers['Authorization'] ? 'Bearer [REDACTED]' : 'none',
      },
      body: body !== undefined ? sanitizeBodyForLogging(body) : undefined,
    });

    // Retry loop: re-issue the request on HTTP 429 with a bounded backoff.
    // `attempt` is 0-based; up to `this.maxRetries` retries follow the initial try.
    for (let attempt = 0; ; attempt++) {
      // Setup per-attempt timeout with AbortController
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      const options: RequestInit = {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      };

      if (serializedBody !== undefined) {
        options.body = serializedBody;
      }

      let response: Response;
      let data: LMApiResponseBody;

      try {
        response = await fetch(url.toString(), options);
        if (response.status >= 300 && response.status < 400) {
          await response.text().catch(() => '');
          throw new LogicMonitorApiError(
            `LogicMonitor API Error: unexpected redirect (${response.status})`,
            {
              status: response.status,
              errorMessage: 'Unexpected HTTP redirect blocked to protect credentials',
              path,
              duration: Date.now() - startTime,
            },
          );
        }
        data = await this.parseResponseBody(response);

        const duration = Date.now() - startTime;

        // Extract and update rate limit info from headers
        const rateLimitInfo = rateLimiter.extractRateLimitInfo(response.headers);
        if (rateLimitInfo) {
          rateLimiter.updateRateLimitInfo('api-request', rateLimitInfo);
          this.logger?.('debug', 'Rate limit info', rateLimitInfo);
        }

        // Log API response
        if (response.ok) {
          this.logger?.('debug', 'LM API Response', {
            status: response.status,
            duration_ms: duration,
            path,
            dataSize: JSON.stringify(data).length,
            responseStructure: {
              hasStatus: !!data.status,
              hasErrmsg: !!data.errmsg,
              hasData: !!data.data,
              topLevelKeys: Object.keys(data),
            },
            rateLimit: rateLimitInfo,
          });
        } else {
          this.logger?.('warn', 'LM API Error Response', {
            status: response.status,
            duration_ms: duration,
            path,
            url: sanitizeUrlForLogging(url),
            error: data.errmsg || response.statusText,
            errorMessage: data.errorMessage,
            errorCode: data.errorCode,
            errorDetail: sanitizeBodyForLogging(data.errorDetail),
            rateLimit: rateLimitInfo,
          });
        }

        if (!response.ok) {
          // Rate limited: back off and retry while attempts remain.
          if (response.status === 429 && attempt < this.maxRetries) {
            const delay = rateLimiter.getRetryDelay(
              response.headers,
              attempt + 1,
              { maxRetries: this.maxRetries },
            );
            this.logger?.('warn', 'Rate limit exceeded, backing off before retry', {
              path,
              attempt: attempt + 1,
              maxRetries: this.maxRetries,
              delayMs: delay,
              rateLimitInfo,
            });
            clearTimeout(timeoutId);
            await rateLimiter.sleep(delay);
            continue;
          }

          if (response.status === 429) {
            this.logger?.('warn', 'Rate limit exceeded, retries exhausted', {
              path,
              attempts: attempt + 1,
              rateLimitInfo,
            });
          }

          // Throw detailed error with all LM API error information
          throw new LogicMonitorApiError(
            `LogicMonitor API Error: ${response.status}`,
            {
              status: response.status,
              errorCode: data.errorCode,
              errorMessage: data.errorMessage || data.errmsg || response.statusText,
              errorDetail: data.errorDetail,
              path,
              duration,
            },
          );
        }

        return data as unknown as T;
      } catch (error) {
        const duration = Date.now() - startTime;

        // Check if error is due to timeout
        const isTimeout = error instanceof Error && error.name === 'AbortError';

        this.logger?.('error', 'LM API Request Failed', {
          method,
          path,
          duration_ms: duration,
          timeout: isTimeout,
          error: error instanceof Error ? error.message : String(error),
        });

        if (isTimeout) {
          throw new Error(`Request timeout after ${this.timeout}ms: ${method} ${path}`);
        }

        throw error;
      } finally {
        // Always clear timeout to prevent memory leaks
        clearTimeout(timeoutId);
      }
    }
  }

  /**
   * Upload a LogicModule file (XML or JSON) via a multipart/form-data request.
   *
   * Used by the import endpoints (e.g. /setting/configsources/importjson). The file
   * content is sent under the "file" form field, matching LogicMonitor's import API.
   * The Content-Type header is intentionally NOT set so that fetch generates the
   * correct multipart boundary automatically.
   */
  protected async requestMultipart<T>(
    path: string,
    fileContent: string,
    fileName: string,
    contentType: string,
    params?: Record<string, string | number | boolean>,
  ): Promise<T> {
    const url = assertSafeApiPath(path, this.baseUrl, this.portalOrigin);

    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          url.searchParams.append(key, String(value));
        }
      });
    }

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${this.bearerToken}`,
      'Accept': 'application/json',
      'X-Version': '3',
    };

    const startTime = Date.now();

    this.logger?.('debug', 'LM API Multipart Request', {
      method: 'POST',
      path,
      url: sanitizeUrlForLogging(url),
      fileName,
      contentType,
      params,
    });

    // Retry loop: re-issue on HTTP 429 with a bounded backoff. The multipart body
    // is rebuilt each attempt so the request stream is fresh.
    for (let attempt = 0; ; attempt++) {
      const form = new FormData();
      form.append('file', new Blob([fileContent], { type: contentType }), fileName);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      let response: Response;
      let data: LMApiResponseBody;

      try {
        response = await fetch(url.toString(), {
          method: 'POST',
          headers,
          body: form,
          redirect: 'manual',
          signal: controller.signal,
        });
        if (response.status >= 300 && response.status < 400) {
          await response.text().catch(() => '');
          throw new LogicMonitorApiError(
            `LogicMonitor API Error: unexpected redirect (${response.status})`,
            {
              status: response.status,
              errorMessage: 'Unexpected HTTP redirect blocked to protect credentials',
              path,
              duration: Date.now() - startTime,
            },
          );
        }
        data = await this.parseResponseBody(response);

        if (!response.ok) {
          if (response.status === 429 && attempt < this.maxRetries) {
            const delay = rateLimiter.getRetryDelay(
              response.headers,
              attempt + 1,
              { maxRetries: this.maxRetries },
            );
            this.logger?.('warn', 'Rate limit exceeded on multipart, backing off before retry', {
              path,
              attempt: attempt + 1,
              maxRetries: this.maxRetries,
              delayMs: delay,
            });
            clearTimeout(timeoutId);
            await rateLimiter.sleep(delay);
            continue;
          }

          throw new LogicMonitorApiError(
            `LogicMonitor API Error: ${response.status}`,
            {
              status: response.status,
              errorCode: data.errorCode,
              errorMessage: data.errorMessage || data.errmsg || response.statusText,
              errorDetail: data.errorDetail,
              path,
              duration: Date.now() - startTime,
            },
          );
        }

        return data as unknown as T;
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'AbortError';
        this.logger?.('error', 'LM API Multipart Request Failed', {
          path,
          timeout: isTimeout,
          error: error instanceof Error ? error.message : String(error),
        });
        if (isTimeout) {
          throw new Error(`Request timeout after ${this.timeout}ms: POST ${path}`);
        }
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  /**
   * Generic pagination helper that automatically fetches all pages
   * @param path - The API path to paginate
   * @param params - Request parameters including optional size/offset
   * @returns Combined results from all pages
   */
  protected async paginateAll<T>(
    path: string,
    params?: Record<string, string | number | boolean>,
  ): Promise<LMListResponse<T>> {
    const size = (params?.size as number) || 1000; // Default to max size for efficiency
    let offset = (params?.offset as number) || 0;
    const initialOffset = offset;
    let allItems: T[] = [];
    let totalCount = 0;
    let hasMore = true;

    this.logger?.('debug', 'Starting pagination', {
      path,
      initialSize: size,
      initialOffset: offset,
      params,
    });

    while (hasMore) {
      try {
        // Make the request with current pagination params
        const response = await this.request<any>(
          'GET',
          path,
          undefined,
          { ...params, size, offset },
        );

        // Log the actual response structure for debugging
        this.logger?.('debug', 'Pagination response structure', {
          path,
          offset,
          responseType: typeof response,
          responseKeys: response ? Object.keys(response) : undefined,
          hasTotal: !!(response?.total),
          hasItems: !!(response?.items),
        });

        // LM API v3 returns {total, items, searchId, isMin} directly
        if (!response || typeof response !== 'object') {
          throw new Error(`Invalid API response for ${path}: response is not an object`);
        }

        if (!('total' in response) || !('items' in response)) {
          this.logger?.('error', 'Unexpected response structure', {
            path,
            offset,
            responseKeys: Object.keys(response),
            response: JSON.stringify(response).substring(0, 500),
          });
          throw new Error(`Invalid API response structure for ${path}: missing total/items properties`);
        }

        // On first iteration, capture the total count
        if (offset === initialOffset) {
          totalCount = response.total || 0;
        }

        // Add items from this page
        const items = response.items || [];
        allItems = allItems.concat(items);

        this.logger?.('debug', 'Fetched page', {
          path,
          offset,
          requestedSize: size,
          returnedSize: items.length,
          totalSoFar: allItems.length,
          total: totalCount,
        });

        // Check if we have more pages or reached the safety cap
        if (
          items.length === 0 ||
          allItems.length >= totalCount ||
          allItems.length >= this.maxPaginateItems
        ) {
          hasMore = false;
        } else {
          // Calculate next offset based on actual items returned
          offset += items.length;
        }
      } catch (error) {
        this.logger?.('error', 'Pagination failed', {
          path,
          offset,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }

    let truncated = false;
    if (allItems.length > this.maxPaginateItems) {
      allItems = allItems.slice(0, this.maxPaginateItems);
      truncated = true;
    } else if (allItems.length >= this.maxPaginateItems && totalCount > allItems.length) {
      truncated = true;
    }

    if (truncated) {
      this.logger?.('warn', 'Pagination truncated at safety cap', {
        path,
        maxPaginateItems: this.maxPaginateItems,
        returnedItems: allItems.length,
        totalAvailable: totalCount,
      });
    }

    this.logger?.('info', 'Pagination complete', {
      path,
      totalPages: Math.ceil(allItems.length / size),
      totalItems: allItems.length,
      expectedTotal: totalCount,
      ...(truncated ? { truncated: true } : {}),
    });

    return {
      total: totalCount,
      items: allItems,
      ...(truncated ? { truncated: true } : {}),
    };
  }

  // --- Internal API v4 portal session delegates (see portal-v4-session.ts) ---

  protected fetchV4CsrfToken(jsessionId?: string) {
    return this.v4SessionManager.fetchCsrfToken(jsessionId);
  }

  protected signInPortalSession(): Promise<PortalV4Session> {
    return this.v4SessionManager.signIn();
  }

  protected ensureV4Session(options?: {
    forceRefresh?: boolean;
    preferLocalLogin?: boolean;
  }): Promise<PortalV4Session> {
    return this.v4SessionManager.ensureSession(options);
  }

  protected requestV4<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.v4SessionManager.request<T>(method, path, body);
  }

  public keepaliveJsessionId(options?: {
    force?: boolean;
    idleThresholdMs?: number;
  }): Promise<JsessionIdKeepaliveResult> {
    return this.v4SessionManager.keepaliveJsessionId(options);
  }

  public startJsessionIdKeepalive(
    intervalMinutes: number = DEFAULT_JSESSIONID_KEEPALIVE_MINUTES,
  ): boolean {
    return this.v4SessionManager.startJsessionIdKeepalive(intervalMinutes);
  }

  public stopJsessionIdKeepalive(): void {
    this.v4SessionManager.stopJsessionIdKeepalive();
  }
}
