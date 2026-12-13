/**
 * Internal LogicMonitor Portal Session & API v4 Manager.
 *
 * Manages Tomcat portal sessions (`JSESSIONID` + dynamically fetched
 * `X-CSRF-Token`), local non-SSO sign-in, authenticated `X-Version: 4`
 * requests, and background idle keepalive for `LM_JSESSIONID`.
 */

import { rateLimiter } from '../../utils/core/rate-limiter.js';
import { LogicMonitorApiError } from '../../utils/core/lm-error.js';
import { MCPError, ErrorCodes } from '../../utils/core/error-handler.js';
import { sanitizeBodyForLogging, sanitizeUrlForLogging } from '../../servers/logger.js';
import { assertSafeApiPath } from './base-client.js';

export const DEFAULT_JSESSIONID_KEEPALIVE_MINUTES = 15;

export interface JsessionIdKeepaliveResult {
  status: 'ok' | 'skipped' | 'expired' | 'error';
  httpStatus?: number;
  reason?: string;
}

export interface PortalV4Session {
  jsessionId: string;
  csrfToken: string;
  source: 'configured' | 'login';
}

export interface PortalV4ResponseBody {
  status?: number;
  errmsg?: string;
  errorMessage?: string;
  errorCode?: number;
  errorDetail?: string | Record<string, unknown> | null;
  data?: unknown;
  [key: string]: unknown;
}

export interface PortalV4SessionConfig {
  company: string;
  portalOrigin: string;
  baseUrl: string;
  username?: string;
  password?: string;
  jsessionId?: string;
  userAgent: string;
  timeout: number;
  maxRetries: number;
  parseResponseBody: (response: Response) => Promise<PortalV4ResponseBody>;
  logger?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: any, requestId?: string) => void;
}

/**
 * Extract the JSESSIONID cookie value from Fetch Response headers.
 * Prefers a JSESSIONID scoped to /santaba when multiple cookies are returned.
 */
export function extractJsessionIdFromHeaders(headers: Headers): string | undefined {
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

export class PortalV4SessionManager {
  private readonly company: string;
  private readonly portalOrigin: string;
  private readonly baseUrl: string;
  private readonly portalUsername?: string;
  private readonly portalPassword?: string;
  private readonly portalJsessionId?: string;
  private readonly userAgent: string;
  private readonly timeout: number;
  private readonly maxRetries: number;
  private readonly parseResponseBody: (response: Response) => Promise<PortalV4ResponseBody>;
  private readonly logger?: PortalV4SessionConfig['logger'];

  private v4Session?: PortalV4Session;
  private v4SessionPromise?: Promise<PortalV4Session>;
  private lastV4ActivityAt: number = 0;
  private keepaliveTimer?: NodeJS.Timeout;
  private keepaliveIntervalMs: number = DEFAULT_JSESSIONID_KEEPALIVE_MINUTES * 60 * 1000;
  private keepaliveActive: boolean = false;

  constructor(config: PortalV4SessionConfig) {
    this.company = config.company;
    this.portalOrigin = config.portalOrigin;
    this.baseUrl = config.baseUrl;
    this.portalUsername = config.username?.trim() || undefined;
    this.portalPassword = config.password || undefined;
    this.portalJsessionId = config.jsessionId?.trim().replace(/^JSESSIONID=/i, '') || undefined;
    this.userAgent = config.userAgent;
    this.timeout = config.timeout;
    this.maxRetries = config.maxRetries;
    this.parseResponseBody = config.parseResponseBody;
    this.logger = config.logger;
  }

  /**
   * Fetch a dynamic X-CSRF-Token from /santaba/rest/functions/dummy (X-Version: 3).
   * Note: sending X-Version: 4 to /functions/dummy returns HTTP 406.
   * When called with an existing JSESSIONID, a Set-Cookie JSESSIONID header in
   * the response indicates that Tomcat rotated the session because it expired.
   */
  async fetchCsrfToken(jsessionId?: string): Promise<{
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
        redirect: 'manual',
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
  async signIn(): Promise<PortalV4Session> {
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
    const pre = await this.fetchCsrfToken();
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
        redirect: 'manual',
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
          redirect: 'manual',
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
    const post = await this.fetchCsrfToken(authJsessionId);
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
  async ensureSession(options?: {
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
        const csrf = await this.fetchCsrfToken(this.portalJsessionId);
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

      const session = await this.signIn();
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
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = assertSafeApiPath(path, this.baseUrl, this.portalOrigin);
    const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;
    const startTime = Date.now();

    let session = await this.ensureSession();
    let reauthenticated = false;

    this.logger?.('debug', 'LM API v4 Request', {
      method,
      path,
      url: sanitizeUrlForLogging(url),
      timeout: this.timeout,
      authSource: session.source,
      body: body !== undefined ? sanitizeBodyForLogging(body) : undefined,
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
          redirect: 'manual',
          signal: controller.signal,
        });

        if (response.status >= 300 && response.status < 400) {
          await response.text().catch(() => '');
          throw new MCPError(
            `LogicMonitor API v4 returned an unexpected HTTP ${response.status} redirect (blocked to protect portal session credentials).`,
            ErrorCodes.AUTHENTICATION_FAILED,
            { status: response.status, path, experimental: true },
            [
              'Your portal session (LM_JSESSIONID) may have expired and triggered an SSO/login redirect — refresh LM_JSESSIONID from an active browser session',
              'Verify LM_COMPANY matches your LogicMonitor portal subdomain',
            ],
          );
        }

        const rawText = await response.text();
        let data: PortalV4ResponseBody = {};
        let isJsonObject = false;
        if (rawText.trim().length > 0) {
          try {
            const parsed: unknown = JSON.parse(rawText);
            if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
              data = parsed as PortalV4ResponseBody;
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
            session = await this.ensureSession({ forceRefresh: true, preferLocalLogin: true });
            continue;
          }

          if (session.source === 'configured' && csrfRequired) {
            this.logger?.('warn', 'LM API v4 returned 401 with X-CSRF-Token: Required, refreshing CSRF token and retrying', {
              path,
            });
            clearTimeout(timeoutId);
            session = await this.ensureSession({ forceRefresh: true });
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
   */
  async keepaliveJsessionId(options?: {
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
      const csrf = await this.fetchCsrfToken(jsessionId);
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
          redirect: 'manual',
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
   */
  startJsessionIdKeepalive(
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
  stopJsessionIdKeepalive(): void {
    this.keepaliveActive = false;
    if (this.keepaliveTimer) {
      clearTimeout(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
  }
}
