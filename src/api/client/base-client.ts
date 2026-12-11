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
export const DEFAULT_JSESSIONID_KEEPALIVE_MINUTES = 15;

export interface JsessionIdKeepaliveResult {
  status: 'ok' | 'skipped' | 'expired' | 'error';
  httpStatus?: number;
  reason?: string;
}

interface PortalV4Session {
  jsessionId: string;
  csrfToken: string;
  source: 'configured' | 'login';
}

/**
 * Extract the JSESSIONID cookie value from Fetch Response headers.
 * Prefers a JSESSIONID scoped to /santaba when multiple cookies are returned.
 */
function extractJsessionIdFromHeaders(headers: Headers): string | undefined {
  const rawCookies: string[] =
    typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const setCookies = rawCookies.length > 0
    ? rawCookies
    : (headers.get('set-cookie') ? [headers.get('set-cookie')!] : []);

  let fallback: string | undefined;
  for (const cookie of setCookies) {
    for (const match of cookie.matchAll(/\bJSESSIONID=([^;,\s]+)/gi)) {
      if (match[1]) {
        if (/;\s*path=\/santaba\b/i.test(cookie)) {
          return match[1];
        }
        fallback = match[1];
      }
    }
  }
  return fallback;
}

export class BaseClient {
  protected company: string;
  protected portalOrigin: string;
  protected baseUrl: string;
  protected bearerToken: string;
  protected portalUsername?: string;
  protected portalPassword?: string;
  protected portalJsessionId?: string;
  protected userAgent: string;
  protected v4Session?: PortalV4Session;
  protected v4SessionPromise?: Promise<PortalV4Session>;
  protected lastV4ActivityAt: number = 0;
  protected keepaliveTimer?: NodeJS.Timeout;
  protected keepaliveIntervalMs: number = DEFAULT_JSESSIONID_KEEPALIVE_MINUTES * 60 * 1000;
  protected keepaliveActive: boolean = false;
  protected timeout: number;
  protected maxRetries: number;
  protected maxPaginateItems: number;
  protected logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, requestId?: string) => void;

  constructor(config: LogicMonitorConfig) {
    this.company = config.company;
    this.portalOrigin = `https://${config.company}.logicmonitor.com`;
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
    const url = new URL(`${this.baseUrl}${path}`);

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
      url: url.toString(),
      params,
      timeout: this.timeout,
      headers: {
        ...(headers['Content-Type'] ? { 'Content-Type': headers['Content-Type'] } : {}),
        'Accept': headers['Accept'],
        'X-Version': headers['X-Version'],
        'Authorization': headers['Authorization'] ? `${headers['Authorization'].substring(0, 20)}...` : 'none',
      },
      body: body ? (serializedBody!.length > 500 ? `${serializedBody!.substring(0, 500)}... (truncated)` : body) : undefined,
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
        signal: controller.signal,
      };

      if (serializedBody !== undefined) {
        options.body = serializedBody;
      }

      let response: Response;
      let data: LMApiResponseBody;

      try {
        response = await fetch(url.toString(), options);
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
            url: url.toString(),
            error: data.errmsg || response.statusText,
            errorMessage: data.errorMessage,
            errorCode: data.errorCode,
            errorDetail: data.errorDetail,
            fullResponse: data,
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
    const url = new URL(`${this.baseUrl}${path}`);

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
      url: url.toString(),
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
          signal: controller.signal,
        });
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

  /**
   * Fetch a dynamic X-CSRF-Token from /santaba/rest/functions/dummy (X-Version: 3).
   * Note: sending X-Version: 4 to /functions/dummy returns HTTP 406.
   * When called with an existing JSESSIONID, a Set-Cookie JSESSIONID header in
   * the response indicates that Tomcat rotated the session because it expired.
   */
  protected async fetchV4CsrfToken(jsessionId?: string): Promise<{
    ok: boolean;
    status: number;
    csrfToken?: string;
    setJsessionId?: string;
  }> {
    const url = `${this.baseUrl}/functions/dummy`;
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'X-CSRF-Token': 'Fetch',
      'X-Version': '3',
    };
    if (jsessionId) {
      headers['Cookie'] = `JSESSIONID=${jsessionId}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      // Drain body so undici releases the connection cleanly.
      await response.text().catch(() => '');

      return {
        ok: response.ok,
        status: response.status,
        csrfToken: response.headers.get('x-csrf-token') || undefined,
        setJsessionId: extractJsessionIdFromHeaders(response.headers),
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Request timeout after ${this.timeout}ms: GET /functions/dummy`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Sign in with a local LogicMonitor portal account (non-SSO, non-2FA) to
   * obtain an authenticated JSESSIONID + X-CSRF-Token pair for internal API v4.
   *
   * Flow:
   * 1. GET /santaba/rest/functions/dummy (X-Version: 3, X-CSRF-Token: Fetch) -> pre-login JSESSIONID & CSRF token
   * 2. POST /santaba/rest/setting/admins/services/signin (JSON body; falls back to /santaba/rpc/signIn on 404/405)
   * 3. GET /santaba/rest/functions/dummy with rotated JSESSIONID -> post-login X-CSRF-Token
   */
  protected async signInPortalSession(): Promise<PortalV4Session> {
    if (!this.portalUsername || !this.portalPassword) {
      throw new MCPError(
        'Local LogicMonitor portal credentials (LM_USERNAME and LM_PASSWORD) are not configured.',
        ErrorCodes.AUTHENTICATION_FAILED,
        { authMethod: 'portal-signin' },
        [
          'Set LM_USERNAME and LM_PASSWORD (for local non-SSO/non-2FA accounts)',
          'Or set LM_JSESSIONID with an authenticated portal session cookie (for SSO/2FA accounts)',
        ],
      );
    }

    this.logger?.('debug', 'LM API v4: starting portal form sign-in', {
      username: this.portalUsername,
    });

    // Step 1: Pre-login session + CSRF token
    const pre = await this.fetchV4CsrfToken();
    if (!pre.ok || !pre.csrfToken || !pre.setJsessionId) {
      throw new MCPError(
        `Failed to initialize LogicMonitor portal session for sign-in (HTTP ${pre.status}).`,
        ErrorCodes.AUTHENTICATION_FAILED,
        { status: pre.status, step: 'pre-login-csrf' },
        [
          'Verify LM_COMPANY is correct and the LogicMonitor portal is reachable',
          'Alternatively, provide an active browser LM_JSESSIONID cookie',
        ],
      );
    }

    // Step 2: JSON portal sign-in (with legacy /santaba/rpc/signIn fallback)
    const signInPayload = JSON.stringify({
      keepMeSignedIn: false,
      username: this.portalUsername,
      password: this.portalPassword,
    });

    let signInResponse: Response;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);
    try {
      signInResponse = await fetch(`${this.baseUrl}/setting/admins/services/signin`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': pre.csrfToken,
          'X-Version': '3',
          'Cookie': `JSESSIONID=${pre.setJsessionId}`,
        },
        body: signInPayload,
        signal: controller.signal,
      });

      if (signInResponse.status === 404 || signInResponse.status === 405) {
        await signInResponse.text().catch(() => '');
        this.logger?.('debug', 'LM API v4: /setting/admins/services/signin unavailable, falling back to /santaba/rpc/signIn', {
          status: signInResponse.status,
        });
        const legacyForm = new URLSearchParams({
          keepMeSignedIn: 'false',
          c: this.company,
          u: this.portalUsername,
          p: this.portalPassword,
        });
        signInResponse = await fetch(`${this.portalOrigin}/santaba/rpc/signIn`, {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-CSRF-Token': pre.csrfToken,
            'Cookie': `JSESSIONID=${pre.setJsessionId}`,
          },
          body: legacyForm.toString(),
          signal: controller.signal,
        });
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Request timeout after ${this.timeout}ms: POST /setting/admins/services/signin`);
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }

    const signInBody = await this.parseResponseBody(signInResponse);
    const bodyErrorStatus = typeof signInBody.status === 'number' && signInBody.status >= 400
      ? signInBody.status
      : undefined;

    if (!signInResponse.ok || bodyErrorStatus !== undefined) {
      const errorDetail =
        signInBody.errorMessage ||
        signInBody.errmsg ||
        signInResponse.statusText ||
        'Portal sign-in failed';
      const status = bodyErrorStatus ?? signInResponse.status;
      const isSsoEnforced = /single sign[- ]?on|\bsso\b|saml/i.test(errorDetail);

      if (isSsoEnforced) {
        throw new MCPError(
          `LogicMonitor portal sign-in blocked because Single Sign-On (SSO) is enforced for "${this.portalUsername}" on ${this.company}.logicmonitor.com (HTTP ${status}: ${errorDetail}). Username/password authentication cannot be used when SSO-only login is enforced.`,
          ErrorCodes.AUTHENTICATION_FAILED,
          {
            status,
            errorCode: signInBody.errorCode,
            step: 'portal-signin',
            reason: 'sso_enforced',
            company: this.company,
            username: this.portalUsername,
          },
          [
            `Option 1 (recommended for SSO portals): Sign into ${this.portalOrigin} in your browser, copy the JSESSIONID cookie scoped to /santaba (DevTools -> Application/Storage -> Cookies), and set LM_JSESSIONID (or --lm-jsessionid) instead of LM_USERNAME/LM_PASSWORD`,
            `Option 2 (local service account): In LogicMonitor (Settings -> Single Sign On / user "${this.portalUsername}"), exempt the account from "Restrict Single Sign-On (SSO)", ensure 2FA is disabled for the service account, and complete any pending first-time EULA acceptance in a browser`,
          ],
        );
      }

      throw new MCPError(
        `LogicMonitor portal sign-in failed (HTTP ${status}): ${errorDetail}`,
        ErrorCodes.AUTHENTICATION_FAILED,
        {
          status,
          errorCode: signInBody.errorCode,
          step: 'portal-signin',
        },
        [
          'Verify LM_USERNAME and LM_PASSWORD are valid for a local LogicMonitor account',
          'Note: accounts using SSO/SAML or interactive 2FA/MFA cannot sign in with username/password — extract an active JSESSIONID from your browser and set LM_JSESSIONID instead',
        ],
      );
    }

    // Tomcat rotates JSESSIONID upon successful login to prevent session fixation.
    const authJsessionId = extractJsessionIdFromHeaders(signInResponse.headers) || pre.setJsessionId;

    // Step 3: Fetch post-login X-CSRF-Token bound to the authenticated JSESSIONID
    const post = await this.fetchV4CsrfToken(authJsessionId);
    if (!post.ok || !post.csrfToken || (post.setJsessionId && post.setJsessionId !== authJsessionId)) {
      throw new MCPError(
        'LogicMonitor portal sign-in succeeded but post-login CSRF token could not be bound to the authenticated session.',
        ErrorCodes.AUTHENTICATION_FAILED,
        { status: post.status, step: 'post-login-csrf' },
        [
          'Verify the local user account does not require interactive 2FA/MFA or SSO',
          'Or provide an active browser session cookie via LM_JSESSIONID',
        ],
      );
    }

    this.logger?.('debug', 'LM API v4: portal sign-in succeeded');
    this.lastV4ActivityAt = Date.now();
    return {
      jsessionId: authJsessionId,
      csrfToken: post.csrfToken,
      source: 'login',
    };
  }

  /**
   * Ensure a valid API v4 portal session (JSESSIONID + X-CSRF-Token) is ready.
   * Deduplicates concurrent session initialization so parallel tool calls do
   * not trigger competing logins (LogicMonitor disables concurrent logins by default).
   */
  protected async ensureV4Session(options?: {
    forceRefresh?: boolean;
    preferLocalLogin?: boolean;
  }): Promise<PortalV4Session> {
    const forceRefresh = options?.forceRefresh === true;
    const preferLocalLogin = options?.preferLocalLogin === true;

    if (!forceRefresh && this.v4Session) {
      return this.v4Session;
    }

    if (this.v4SessionPromise) {
      return this.v4SessionPromise;
    }

    const resolveSession = async (): Promise<PortalV4Session> => {
      const hasJsessionId = Boolean(this.portalJsessionId);
      const hasLocalLogin = Boolean(this.portalUsername && this.portalPassword);

      if (!hasJsessionId && !hasLocalLogin) {
        throw new MCPError(
          'Experimental log search requires LogicMonitor portal session authentication (LM_JSESSIONID or local LM_USERNAME + LM_PASSWORD). LogicMonitor internal API v4 does not accept API Bearer tokens (LM_BEARER_TOKEN).',
          ErrorCodes.AUTHENTICATION_FAILED,
          { authRequired: ['LM_JSESSIONID', 'LM_USERNAME+LM_PASSWORD'] },
          [
            'Option 1 (SSO/2FA or browser session): set LM_JSESSIONID (or --lm-jsessionid) to an active portal JSESSIONID cookie',
            'Option 2 (local non-SSO, non-2FA user): set both LM_USERNAME (--lm-username) and LM_PASSWORD (--lm-password)',
          ],
        );
      }

      if (hasJsessionId && !preferLocalLogin) {
        const csrf = await this.fetchV4CsrfToken(this.portalJsessionId);
        const sessionRotated = Boolean(csrf.setJsessionId && csrf.setJsessionId !== this.portalJsessionId);

        if (csrf.ok && csrf.csrfToken && !sessionRotated) {
          const session: PortalV4Session = {
            jsessionId: this.portalJsessionId!,
            csrfToken: csrf.csrfToken,
            source: 'configured',
          };
          this.v4Session = session;
          return session;
        }

        if (hasLocalLogin) {
          this.logger?.('warn', 'LM API v4: configured LM_JSESSIONID appears expired or invalid, falling back to local username/password sign-in', {
            sessionRotated,
            status: csrf.status,
          });
        } else {
          const reason = sessionRotated
            ? 'LM_JSESSIONID has expired (LogicMonitor issued a new unauthenticated session).'
            : `Failed to fetch X-CSRF-Token using LM_JSESSIONID (HTTP ${csrf.status}).`;
          throw new MCPError(
            reason,
            ErrorCodes.AUTHENTICATION_FAILED,
            { status: csrf.status, sessionRotated },
            [
              'Refresh LM_JSESSIONID from an active LogicMonitor browser session (DevTools -> Cookies -> JSESSIONID scoped to /santaba)',
              'Or configure local non-SSO/non-2FA credentials via LM_USERNAME and LM_PASSWORD',
            ],
          );
        }
      }

      const session = await this.signInPortalSession();
      this.v4Session = session;
      return session;
    };

    this.v4SessionPromise = resolveSession().finally(() => {
      this.v4SessionPromise = undefined;
    });

    return this.v4SessionPromise;
  }

  /**
   * Make an authenticated request to LogicMonitor's internal API v4 (`X-Version: 4`).
   *
   * Uses Tomcat portal session authentication (`Cookie: JSESSIONID=...` +
   * `X-CSRF-Token: ...`) and intentionally omits the `Authorization` header
   * (LogicMonitor rejects any `Authorization` header on API v4 with HTTP 400).
   */
  protected async requestV4<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;
    const startTime = Date.now();

    let session = await this.ensureV4Session();
    let reauthenticated = false;

    this.logger?.('debug', 'LM API v4 Request', {
      method,
      path,
      url: url.toString(),
      timeout: this.timeout,
      authSource: session.source,
      body: serializedBody
        ? (serializedBody.length > 500 ? `${serializedBody.substring(0, 500)}... (truncated)` : body)
        : undefined,
    });

    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = {
        'Accept': 'application/json',
        'X-Version': '4',
        'X-CSRF-Token': session.csrfToken,
        'Cookie': `JSESSIONID=${session.jsessionId}`,
        'User-Agent': this.userAgent,
        'Origin': this.portalOrigin,
        'Referer': `${this.portalOrigin}/santaba/uiv4/logs`,
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-site',
      };
      if (serializedBody !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);

      try {
        const response = await fetch(url.toString(), {
          method,
          headers,
          ...(serializedBody !== undefined ? { body: serializedBody } : {}),
          signal: controller.signal,
        });

        const rawText = await response.text();
        let data: LMApiResponseBody = {};
        let isJsonObject = false;
        if (rawText.trim().length > 0) {
          try {
            const parsed: unknown = JSON.parse(rawText);
            if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
              data = parsed as LMApiResponseBody;
              isJsonObject = true;
            }
          } catch {
            data = { errmsg: rawText || response.statusText };
          }
        }
        const duration = Date.now() - startTime;

        const rateLimitInfo = rateLimiter.extractRateLimitInfo(response.headers);
        if (rateLimitInfo) {
          rateLimiter.updateRateLimitInfo('api-v4-request', rateLimitInfo);
          this.logger?.('debug', 'Rate limit info (API v4)', rateLimitInfo);
        }

        if (response.ok) {
          if (!isJsonObject) {
            const contentType = response.headers.get('content-type') || 'unknown';
            const bodyPreview = rawText.trim().substring(0, 200);
            this.logger?.('warn', 'LM API v4 returned unexpected non-JSON response', {
              status: response.status,
              path,
              contentType,
              bodyLength: rawText.length,
            });
            throw new MCPError(
              `Unexpected non-JSON response from experimental LogicMonitor API v4 endpoint (${path}, HTTP ${response.status}).`,
              ErrorCodes.API_REQUEST_FAILED,
              {
                status: response.status,
                path,
                contentType,
                experimental: true,
                bodyPreview,
              },
              [
                'If the response is an HTML login page, your portal session (LM_JSESSIONID) may have expired or redirected to SSO',
                'Experimental tools rely on unofficial LogicMonitor API v4 endpoints that may change or stop working at any time',
                'Check the LogicMonitor portal logs UI to verify if the endpoint or response format changed',
              ],
            );
          }

          const bodyErrorStatus =
            typeof data.status === 'number' && data.status >= 400 ? data.status : undefined;
          const hasErrorEnvelope =
            (typeof data.errorMessage === 'string' && data.errorMessage.trim().length > 0) ||
            bodyErrorStatus !== undefined;

          if (hasErrorEnvelope) {
            throw new LogicMonitorApiError(
              `LogicMonitor API v4 Error: ${bodyErrorStatus ?? response.status}`,
              {
                status: bodyErrorStatus ?? response.status,
                errorCode: data.errorCode,
                errorMessage: data.errorMessage || data.errmsg || response.statusText,
                errorDetail: data.errorDetail,
                path,
                duration,
              },
            );
          }

          this.lastV4ActivityAt = Date.now();
          this.logger?.('debug', 'LM API v4 Response', {
            status: response.status,
            duration_ms: duration,
            path,
            dataSize: JSON.stringify(data).length,
          });
          return data as unknown as T;
        }

        // Handle expired session or CSRF rejection with a single re-auth retry
        if (response.status === 401 && !reauthenticated) {
          reauthenticated = true;
          const csrfRequired = response.headers.get('x-csrf-token')?.toLowerCase() === 'required';
          const hasLocalLogin = Boolean(this.portalUsername && this.portalPassword);
          this.v4Session = undefined;

          if (hasLocalLogin) {
            this.logger?.('warn', 'LM API v4 returned 401, re-authenticating portal session and retrying', {
              path,
              csrfRequired,
            });
            clearTimeout(timeoutId);
            session = await this.ensureV4Session({ forceRefresh: true, preferLocalLogin: true });
            continue;
          }

          if (session.source === 'configured' && csrfRequired) {
            this.logger?.('warn', 'LM API v4 returned 401 with X-CSRF-Token: Required, refreshing CSRF token and retrying', {
              path,
            });
            clearTimeout(timeoutId);
            session = await this.ensureV4Session({ forceRefresh: true });
            continue;
          }
        }

        // Rate limited: back off and retry while attempts remain
        if (response.status === 429 && attempt < this.maxRetries) {
          const delay = rateLimiter.getRetryDelay(
            response.headers,
            attempt + 1,
            { maxRetries: this.maxRetries },
          );
          this.logger?.('warn', 'LM API v4 rate limit exceeded, backing off before retry', {
            path,
            attempt: attempt + 1,
            maxRetries: this.maxRetries,
            delayMs: delay,
          });
          clearTimeout(timeoutId);
          await rateLimiter.sleep(delay);
          continue;
        }

        this.logger?.('warn', 'LM API v4 Error Response', {
          status: response.status,
          duration_ms: duration,
          path,
          errorMessage: data.errorMessage || data.errmsg || response.statusText,
          errorCode: data.errorCode,
        });

        if (response.status === 401) {
          throw new MCPError(
            `LogicMonitor API v4 authentication failed (HTTP 401): ${data.errorMessage || data.errmsg || 'Unauthorized'}`,
            ErrorCodes.AUTHENTICATION_FAILED,
            { status: 401, path, errorCode: data.errorCode },
            [
              'If using LM_JSESSIONID, the session has likely expired — copy a fresh JSESSIONID cookie from your LogicMonitor browser session',
              'If using LM_USERNAME and LM_PASSWORD, verify credentials and ensure the account does not enforce SSO or interactive 2FA/MFA',
              'Verify the account has "Logs & Traces -> Logs (View)" and "Logs & Traces -> Partitions (View)" permissions',
            ],
          );
        }

        throw new LogicMonitorApiError(
          `LogicMonitor API v4 Error: ${response.status}`,
          {
            status: response.status,
            errorCode: data.errorCode,
            errorMessage: data.errorMessage || data.errmsg || response.statusText,
            errorDetail: data.errorDetail,
            path,
            duration,
          },
        );
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'AbortError';
        if (isTimeout) {
          throw new Error(`Request timeout after ${this.timeout}ms: ${method} ${path}`);
        }
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  /**
   * Perform a single lightweight authenticated keepalive check for JSESSIONID.
   *
   * Skips the network call if the portal session was already used within
   * `idleThresholdMs` (unless `force: true`). Otherwise:
   * 1. Fetches X-CSRF-Token via `GET /santaba/rest/functions/dummy` (X-Version: 3)
   *    and checks whether Tomcat rotated JSESSIONID (session already expired).
   * 2. Touches `GET /santaba/rest/device/devices?size=1` (X-Version: 3) using
   *    `Cookie: JSESSIONID=...` + `X-CSRF-Token` (no `Authorization` header) to
   *    reset Tomcat's inactivity timer and verify HTTP 200 vs 401.
   */
  public async keepaliveJsessionId(options?: {
    force?: boolean;
    idleThresholdMs?: number;
  }): Promise<JsessionIdKeepaliveResult> {
    const jsessionId = this.v4Session?.jsessionId ?? this.portalJsessionId;
    if (!jsessionId) {
      return { status: 'skipped', reason: 'no_jsessionid' };
    }

    const thresholdMs = options?.idleThresholdMs ?? this.keepaliveIntervalMs;
    if (
      !options?.force &&
      this.lastV4ActivityAt > 0 &&
      Date.now() - this.lastV4ActivityAt < thresholdMs
    ) {
      this.logger?.('debug', 'LM API v4: skipping JSESSIONID keepalive (session used recently)');
      return { status: 'skipped', reason: 'recently_used' };
    }

    try {
      // Step 1: Fetch CSRF token and detect if Tomcat rotated JSESSIONID (expired)
      const csrf = await this.fetchV4CsrfToken(jsessionId);
      if (csrf.setJsessionId && csrf.setJsessionId !== jsessionId) {
        this.v4Session = undefined;
        this.logger?.(
          'warn',
          'LM API v4: JSESSIONID keepalive detected expired session (server issued a new unauthenticated session)',
        );
        return { status: 'expired', httpStatus: csrf.status, reason: 'session_rotated' };
      }

      if (!csrf.ok || !csrf.csrfToken) {
        this.logger?.('warn', 'LM API v4: JSESSIONID keepalive failed to fetch CSRF token', {
          status: csrf.status,
        });
        return { status: 'error', httpStatus: csrf.status, reason: 'csrf_fetch_failed' };
      }

      // Step 2: Touch lightweight authenticated endpoint to reset inactivity timer
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);
      try {
        const response = await fetch(`${this.baseUrl}/device/devices?size=1`, {
          method: 'GET',
          headers: {
            'Accept': 'application/json',
            'X-Version': '3',
            'X-CSRF-Token': csrf.csrfToken,
            'Cookie': `JSESSIONID=${jsessionId}`,
          },
          signal: controller.signal,
        });
        await response.text().catch(() => '');

        if (response.status === 200) {
          this.lastV4ActivityAt = Date.now();
          this.v4Session = {
            jsessionId,
            csrfToken: csrf.csrfToken,
            source: this.v4Session?.source ?? 'configured',
          };
          this.logger?.('debug', 'LM API v4: JSESSIONID keepalive succeeded (HTTP 200)');
          return { status: 'ok', httpStatus: 200 };
        }

        if (response.status === 401) {
          this.v4Session = undefined;
          this.logger?.(
            'warn',
            'LM API v4: JSESSIONID keepalive failed with HTTP 401 (session expired or unauthorized)',
          );
          return { status: 'expired', httpStatus: 401, reason: 'unauthorized' };
        }

        this.logger?.('warn', 'LM API v4: JSESSIONID keepalive returned unexpected HTTP status', {
          status: response.status,
        });
        return { status: 'error', httpStatus: response.status, reason: `http_${response.status}` };
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error) {
      this.logger?.('warn', 'LM API v4: JSESSIONID keepalive request error', {
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        status: 'error',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Start background idle keepalive for a configured `LM_JSESSIONID`.
   *
   * Uses a self-rescheduling unref'd timer so that:
   * - If `exp_search_logs` (or another v4 call) was used within `intervalMinutes`,
   *   no keepalive ping is sent and the next check is rescheduled for the
   *   remaining idle window.
   * - If the configured `LM_JSESSIONID` expires (portal restart / absolute cap),
   *   the timer stops pinging automatically until restarted with a fresh cookie.
   *
   * @returns `true` if the keepalive timer was started, `false` otherwise.
   */
  public startJsessionIdKeepalive(
    intervalMinutes: number = DEFAULT_JSESSIONID_KEEPALIVE_MINUTES,
  ): boolean {
    this.stopJsessionIdKeepalive();

    if (!this.portalJsessionId || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
      return false;
    }

    const intervalMs = Math.max(1000, Math.round(intervalMinutes * 60 * 1000));
    this.keepaliveIntervalMs = intervalMs;
    this.keepaliveActive = true;

    const scheduleNext = (delayMs: number) => {
      if (!this.keepaliveActive) {
        return;
      }
      this.keepaliveTimer = setTimeout(async () => {
        if (!this.keepaliveActive) {
          return;
        }

        if (this.lastV4ActivityAt > 0) {
          const elapsed = Date.now() - this.lastV4ActivityAt;
          if (elapsed < intervalMs) {
            scheduleNext(Math.max(1000, intervalMs - elapsed));
            return;
          }
        }

        const result = await this.keepaliveJsessionId({ idleThresholdMs: intervalMs });
        if (!this.keepaliveActive) {
          return;
        }

        if (result.status === 'expired' && !(this.portalUsername && this.portalPassword)) {
          this.logger?.(
            'warn',
            'LM API v4: stopping JSESSIONID keepalive because the session expired; refresh LM_JSESSIONID and restart the server',
          );
          this.stopJsessionIdKeepalive();
          return;
        }

        scheduleNext(intervalMs);
      }, delayMs);

      // Never keep the Node.js event loop alive solely for keepalive pings.
      if (typeof this.keepaliveTimer.unref === 'function') {
        this.keepaliveTimer.unref();
      }
    };

    scheduleNext(intervalMs);
    return true;
  }

  /** Stop any active JSESSIONID background keepalive timer. */
  public stopJsessionIdKeepalive(): void {
    this.keepaliveActive = false;
    if (this.keepaliveTimer) {
      clearTimeout(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
  }
}
