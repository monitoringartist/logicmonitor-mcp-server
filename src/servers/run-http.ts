/**
 * SSE / Streamable-HTTP transport runner for the LogicMonitor (LM) MCP server.
 *
 * Extracted from the unified entry point; `index.ts` calls `runHttp` for all
 * non-stdio transports. Express app construction is separated into
 * `createHttpApp` so HTTP middleware, authentication, CORS, trust-proxy, and
 * error handling can be unit-tested directly without binding a port.
 */

import { Tool } from '@modelcontextprotocol/server';
import express, { Express, Request, Response, NextFunction } from 'express';
import session from 'express-session';
import passport from 'passport';
import rateLimit from 'express-rate-limit';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import lusca from 'lusca';
import https from 'https';
import fs from 'fs';
import crypto from 'crypto';
import { LogicMonitorClient } from '../api/client.js';
import { LogicMonitorHandlers } from '../api/handlers.js';
import { resolveServerTools } from '../api/tools.js';
import { CollapsedToolRoute } from '../api/tools/collapse.js';
import { startPeriodicCleanup } from '../utils/core/token-refresh.js';
import { configureOAuthStrategy } from '../utils/core/oauth-strategy.js';
import { getJWTValidator, isJWT } from '../utils/core/jwt-validator.js';
import { ScopeManager } from '../utils/core/scope-manager.js';
import { startOAuthCleanup } from '../utils/core/oauth-as.js';
import { parseServerAddress, ServerConfig } from '../utils/core/cli-config.js';
import { createHttpLogger, escapeHtml, LogFormat, LogLevel, LoggerFn } from './logger.js';
import { registerOAuthRoutes } from './oauth-routes.js';
import { registerMcpRoutes, McpRoutesHandle } from './mcp-routes.js';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function extractHostnameFromHeader(rawHost: string): string | null {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end !== -1 ? trimmed.slice(0, end + 1) : null;
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const DEFAULT_BODY_LIMIT = '1mb';
const DEFAULT_SESSION_SCOPE_MAX_ENTRIES = 10_000;
const DEFAULT_SESSION_SCOPE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Constant-time string comparison using fixed-length SHA-256 digests so token
 * verification does not leak length or prefix timing information.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Drop-in `Map` subclass with FIFO size cap and TTL expiration to prevent
 * unbounded memory growth in long-running HTTP servers.
 */
export class BoundedTTLMap<K, V> extends Map<K, V> {
  private readonly timestamps = new Map<K, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number = DEFAULT_SESSION_SCOPE_MAX_ENTRIES, ttlMs: number = DEFAULT_SESSION_SCOPE_TTL_MS) {
    super();
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  private prune(now: number = Date.now()): void {
    const cutoff = now - this.ttlMs;
    for (const [key, createdAt] of this.timestamps) {
      if (createdAt < cutoff) {
        this.timestamps.delete(key);
        super.delete(key);
      } else {
        break;
      }
    }
    while (super.size > this.maxEntries) {
      const oldestKey = super.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.timestamps.delete(oldestKey);
      super.delete(oldestKey);
    }
  }

  override set(key: K, value: V): this {
    const now = Date.now();
    // Refresh insertion order for existing keys so FIFO reflects last write
    if (super.has(key)) {
      super.delete(key);
      this.timestamps.delete(key);
    }
    super.set(key, value);
    this.timestamps.set(key, now);
    this.prune(now);
    return this;
  }

  override get(key: K): V | undefined {
    const createdAt = this.timestamps.get(key);
    if (createdAt !== undefined && Date.now() - createdAt > this.ttlMs) {
      this.timestamps.delete(key);
      super.delete(key);
      return undefined;
    }
    return super.get(key);
  }

  override delete(key: K): boolean {
    this.timestamps.delete(key);
    return super.delete(key);
  }

  override clear(): void {
    this.timestamps.clear();
    super.clear();
  }
}

export interface CreateHttpAppOptions {
  /** Override logger (useful in tests). */
  log?: LoggerFn;
  /** Inject a pre-configured LogicMonitorClient (useful in tests). */
  lmClient?: LogicMonitorClient;
  /** Inject a pre-configured LogicMonitorHandlers (useful in tests). */
  lmHandlers?: LogicMonitorHandlers;
  /** Start background keepalive / OAuth cleanup timers (default: false in createHttpApp, true in runHttp). */
  startBackgroundTasks?: boolean;
}

export interface HttpAppContext {
  app: Express;
  host: string;
  port: number;
  transportMode: 'http-only' | 'sse-only' | 'both';
  hasAuthentication: boolean;
  tools: Tool[];
  collapseRoutes?: Map<string, CollapsedToolRoute>;
  lmClient?: LogicMonitorClient;
  lmHandlers?: LogicMonitorHandlers;
  sessionScopes: BoundedTTLMap<string, string>;
  mcpHandle: McpRoutesHandle;
  log: LoggerFn;
  cleanup: () => void;
}

/**
 * Construct and configure the Express application for HTTP/SSE MCP transports
 * without starting a network listener.
 */
export function createHttpApp(
  appConfig: ServerConfig,
  version: string,
  options: CreateHttpAppOptions = {},
): HttpAppContext {
  const SERVER_VERSION = version;
  const TRANSPORT = appConfig.transport;
  const LM_COMPANY = appConfig.lmCompany;
  const LM_BEARER_TOKEN = appConfig.lmBearerToken;
  const ONLY_READONLY_TOOLS = appConfig.readOnly;
  const ENABLE_EXPERIMENTAL_TOOLS = appConfig.enableExperimentalTools;

  const oauthConfig = appConfig.oauth;
  const hasAuthentication = !!(oauthConfig || appConfig.mcpBearerToken);

  if (!hasAuthentication) {
    console.error('⚠️  WARNING: Running WITHOUT authentication (MCP_ALLOW_UNAUTHENTICATED=true).');
    console.error('   Any client that can reach this server may delete devices, alert rules, etc.');
    console.error('');
    console.error('   For production use, configure authentication instead:');
    console.error('');
    console.error('   Option 1: Static Bearer Token');
    console.error('      export MCP_BEARER_TOKEN=your-secret-token-here');
    console.error('');
    console.error('   Option 2: OAuth/OIDC');
    console.error('      export OAUTH_PROVIDER=github');
    console.error('      export OAUTH_CLIENT_ID=your-client-id');
    console.error('      export OAUTH_CLIENT_SECRET=your-client-secret');
    console.error('');
  }

  const { host: HOST, port: PORT } = parseServerAddress(appConfig.address);
  const formattedHost = HOST.includes(':') ? `[${HOST}]` : HOST;
  const useTLS = !!(appConfig.tlsCertFile && appConfig.tlsKeyFile);
  const protocolScheme = useTLS ? 'https' : 'http';

  const BASE_URL = process.env.BASE_URL || `${protocolScheme}://${formattedHost}:${PORT}`;
  const TRANSPORT_MODE = (process.env.TRANSPORT_MODE || 'both') as 'http-only' | 'sse-only' | 'both';
  const MCP_ENDPOINT_PATH = appConfig.endpointPath;
  const MCP_BEARER_TOKEN = appConfig.mcpBearerToken;

  const LOG_LEVEL = (process.env.MCP_LOG_LEVEL || appConfig.logLevel) as LogLevel;
  const LOG_FORMAT = (process.env.MCP_LOG_FORMAT || appConfig.logFormat) as LogFormat;
  const log = options.log ?? createHttpLogger(LOG_LEVEL, LOG_FORMAT);

  log('info', 'Server configuration', {
    port: PORT,
    transport: TRANSPORT,
    transport_mode: TRANSPORT_MODE,
    oauth_provider: oauthConfig?.provider || 'none',
    static_token: MCP_BEARER_TOKEN ? 'configured' : 'none',
    token_refresh: oauthConfig?.tokenRefreshEnabled || false,
    log_level: LOG_LEVEL,
    log_format: LOG_FORMAT,
    read_only: ONLY_READONLY_TOOLS,
    experimental_tools: ENABLE_EXPERIMENTAL_TOOLS,
    stateless_http: appConfig.statelessHttp ?? true,
  });

  if (oauthConfig) {
    configureOAuthStrategy(oauthConfig);
  }

  // Only enable JWT Bearer validation when OAuth is configured.
  const jwtValidator = oauthConfig
    ? getJWTValidator({
      issuer: BASE_URL,
      audience: BASE_URL,
      expiresIn: 3600,
      algorithm: 'HS256',
    })
    : undefined;

  const app = express();
  app.disable('x-powered-by');

  const isProduction = process.env.NODE_ENV === 'production';
  const useSecureCookies = isProduction || useTLS || BASE_URL.startsWith('https://');

  // Baseline HTTP security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    if (useSecureCookies) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  const rawTrustProxy = process.env.EXPRESS_TRUST_PROXY?.trim();
  if (!rawTrustProxy) {
    app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  } else if (rawTrustProxy.toLowerCase() === 'false' || rawTrustProxy === '0') {
    app.set('trust proxy', false);
  } else if (rawTrustProxy.toLowerCase() === 'true') {
    app.set('trust proxy', true);
  } else {
    const numeric = Number(rawTrustProxy);
    app.set('trust proxy', Number.isInteger(numeric) && numeric > 0 ? numeric : rawTrustProxy);
  }

  // DNS rebinding protection: validate the Host header when bound to loopback,
  // a specific host, or when ALLOWED_HOSTS / BASE_URL is explicitly configured.
  const explicitAllowedHosts = process.env.ALLOWED_HOSTS?.split(',').map(h => h.trim().toLowerCase()).filter(Boolean) || [];
  let baseUrlHostname: string | undefined;
  let baseUrlOrigin: string | undefined;
  try {
    const parsedBase = new URL(BASE_URL);
    baseUrlHostname = parsedBase.hostname.toLowerCase();
    baseUrlOrigin = parsedBase.origin;
  } catch {
    // Ignore unparseable BASE_URL
  }

  const hostLower = HOST.toLowerCase();
  const isWildcardBind = hostLower === '0.0.0.0' || hostLower === '::' || hostLower === '[::]';
  const isLoopbackBind = LOOPBACK_HOSTNAMES.has(hostLower);
  const enforceHostCheck =
    explicitAllowedHosts.length > 0 ||
    isLoopbackBind ||
    !isWildcardBind ||
    Boolean(process.env.BASE_URL && baseUrlHostname);

  if (enforceHostCheck) {
    const allowedHostnames = new Set<string>([
      ...explicitAllowedHosts,
      ...(baseUrlHostname ? [baseUrlHostname] : []),
      ...(isLoopbackBind ? ['localhost', '127.0.0.1', '[::1]', '::1'] : []),
      ...(!isWildcardBind ? [hostLower, '127.0.0.1', 'localhost', '[::1]', '::1'] : ['127.0.0.1', 'localhost', '[::1]', '::1']),
    ]);

    app.use((req: Request, res: Response, next: NextFunction) => {
      const hostHeader = req.headers.host;
      if (!hostHeader) {
        return res.status(400).json({ error: 'invalid_host', error_description: 'Missing Host header' });
      }
      const reqHostname = extractHostnameFromHeader(hostHeader);
      const normalized = reqHostname?.replace(/^\[|\]$/g, '');
      if (!reqHostname || (!allowedHostnames.has(reqHostname) && (!normalized || !allowedHostnames.has(normalized)))) {
        log('warn', 'Rejected request with disallowed Host header (DNS rebinding protection)', {
          host: hostHeader,
          path: req.path,
        });
        return res.status(403).json({
          error: 'invalid_host',
          error_description: 'Host header is not allowed',
        });
      }
      return next();
    });
  }

  app.use((req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const requestId = crypto.randomBytes(8).toString('hex');
    (req as any).requestId = requestId;

    log('debug', 'Incoming request', {
      method: req.method,
      endpoint: req.path,
      query: req.query,
      headers: {
        'content-type': req.get('content-type'),
        'authorization': req.get('authorization') ? 'Bearer ***' : 'none',
        'user-agent': req.get('user-agent'),
      },
    }, requestId);

    res.on('finish', () => {
      log('debug', 'Response sent', {
        status: res.statusCode,
        duration_ms: Date.now() - startTime,
      }, requestId);
    });

    next();
  });

  // Strict Origin validation (MCP Streamable HTTP / SSE security requirement) + CORS
  const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',').map(o => o.trim()).filter(Boolean) || [];
  const allowAllOrigins = allowedOrigins.includes('*');
  const hasExplicitAllowlist = allowedOrigins.length > 0 && !allowAllOrigins;
  const corsCredentials = hasExplicitAllowlist;

  if (!hasExplicitAllowlist) {
    if (isProduction) {
      log('warn', 'ALLOWED_ORIGINS is not set in production: cross-origin browser requests will be denied. Set ALLOWED_ORIGINS to a comma-separated list of trusted origins to permit them.');
    } else if (allowAllOrigins) {
      log('warn', "ALLOWED_ORIGINS includes '*': reflecting all origins without credentials. Avoid wildcard origins in production.");
    } else {
      log('warn', 'ALLOWED_ORIGINS is not set: allowing same-origin and loopback origins only on MCP endpoints. Set ALLOWED_ORIGINS for cross-origin browser clients.');
    }
  }

  const isOriginAllowedForRequest = (origin: string, req: Request): boolean => {
    const requestSelfOrigin = req.headers.host ? `${req.protocol}://${req.headers.host}` : undefined;
    if (origin === requestSelfOrigin || (baseUrlOrigin && origin === baseUrlOrigin)) {
      return true;
    }
    if (hasExplicitAllowlist) {
      return allowedOrigins.includes(origin);
    }
    if (allowAllOrigins) {
      return true;
    }
    if (isProduction) {
      return false;
    }
    // Non-production default: allow loopback origins only on MCP endpoints to defend against CSRF/DNS rebinding
    const isMcpRoute = req.path.startsWith('/mcp') || req.path.startsWith(MCP_ENDPOINT_PATH);
    if (isMcpRoute) {
      return isLoopbackOrigin(origin);
    }
    return true;
  };

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowedForRequest(origin, req)) {
      log('warn', 'Rejected request with disallowed Origin header', {
        origin,
        path: req.path,
      }, (req as any).requestId);
      return res.status(403).json({
        error: 'origin_not_allowed',
        error_description: 'Origin header is not allowed',
      });
    }
    return next();
  });

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (hasExplicitAllowlist) {
        return callback(null, allowedOrigins.includes(origin));
      }
      if (allowAllOrigins || !isProduction) return callback(null, true);
      return callback(null, false);
    },
    credentials: corsCredentials,
    exposedHeaders: ['Mcp-Session-Id'],
    allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id', 'mcp-protocol-version', 'mcp-method', 'mcp-name', 'last-event-id'],
  }));

  app.use(express.json({ limit: DEFAULT_BODY_LIMIT }));
  app.use(express.text({ type: 'application/json', limit: DEFAULT_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }));
  app.use(cookieParser());

  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 500,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests from this IP, please try again later.',
  });
  app.use(globalLimiter);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests from this IP, please try again later.',
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many login attempts, please try again later.',
  });

  const healthLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many health check requests, please try again later.',
  });

  if (oauthConfig) {
    app.use(
      session({
        secret: oauthConfig.sessionSecret,
        resave: false,
        saveUninitialized: false,
        cookie: {
          secure: useSecureCookies,
          httpOnly: true,
          sameSite: 'lax',
          maxAge: 24 * 60 * 60 * 1000,
        },
      }),
    );

    app.use(passport.initialize());
    app.use(passport.session());

    // Scope lusca.csrf() strictly to authenticated session-backed web routes so
    // unauthenticated requests (e.g. GET /status or 404s) cannot allocate MemoryStore sessions.
    app.use('/csrf-token', lusca.csrf());
  }

  const sessionScopes = new BoundedTTLMap<string, string>();
  const availableScopes = ScopeManager.getAvailableScopes();
  const defaultAccessScope = (
    ONLY_READONLY_TOOLS
      ? availableScopes.filter(scope => !ScopeManager.isWriteScope(scope))
      : availableScopes
  ).join(' ');

  function authenticateRequest(req: Request): {
    authenticated: boolean;
    authMethod?: 'anonymous' | 'bearer-static' | 'bearer-jwt' | 'session';
    jwtAudienceError?: boolean;
  } {
    const requestId = (req as any).requestId;

    if (!hasAuthentication) {
      (req as any).user = {
        id: 'anonymous',
        username: 'anonymous',
        displayName: 'Anonymous User',
      };
      (req as any).tokenScope = defaultAccessScope;
      log('debug', 'Unauthenticated access allowed (no auth configured)', undefined, requestId);
      return { authenticated: true, authMethod: 'anonymous' };
    }

    // Check explicit Authorization: Bearer token FIRST so a browser session cookie
    // never silently overrides a narrower scoped Bearer token.
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);

      if (MCP_BEARER_TOKEN && timingSafeStringEqual(token, MCP_BEARER_TOKEN)) {
        (req as any).user = {
          id: 'static-token-user',
          username: 'static-token-user',
          displayName: 'Static Token User',
        };
        (req as any).tokenScope = defaultAccessScope;
        log('debug', 'Authenticated via static Bearer token', undefined, requestId);
        return { authenticated: true, authMethod: 'bearer-static' };
      }

      if (jwtValidator && isJWT(token)) {
        const validationResult = jwtValidator.validateToken(token, BASE_URL);

        if (validationResult.valid && validationResult.payload) {
          (req as any).user = validationResult.payload.user || {
            id: validationResult.payload.sub,
            username: validationResult.payload.sub,
            displayName: validationResult.payload.sub,
          };
          (req as any).tokenScope = validationResult.payload.scope;
          (req as any).tokenPayload = validationResult.payload;

          const sessionId = (req.session as any)?.id;
          if (sessionId) {
            sessionScopes.set(sessionId, validationResult.payload.scope || 'mcp:tools');
          }

          log('debug', 'Authenticated via JWT Bearer token', {
            username: (req as any).user.username,
            audience: validationResult.payload.aud,
            scope: validationResult.payload.scope,
          }, requestId);
          return { authenticated: true, authMethod: 'bearer-jwt' };
        }

        log('warn', 'JWT validation failed', {
          error: validationResult.error,
          errorCode: validationResult.errorCode,
        }, requestId);

        if (validationResult.errorCode === 'invalid_audience') {
          return { authenticated: false, jwtAudienceError: true };
        }
      }

      // An Authorization: Bearer header was supplied but failed validation;
      // do not silently fall back to a browser session cookie.
      return { authenticated: false };
    }

    if (typeof req.isAuthenticated === 'function' && req.isAuthenticated()) {
      // Do not permit cookie-only authentication on CSRF-exempt MCP API endpoints
      // (clients must send Authorization: Bearer tokens).
      const isMcpRoute = req.path.startsWith('/mcp') || req.path.startsWith(MCP_ENDPOINT_PATH);
      if (isMcpRoute) {
        log('warn', 'Rejected cookie-only authentication on MCP endpoint (Bearer token required)', {
          method: req.method,
          path: req.path,
        }, requestId);
        return { authenticated: false };
      }

      const sessionId = (req.session as any)?.id;
      (req as any).tokenScope = (sessionId && sessionScopes.get(sessionId)) || defaultAccessScope;
      return { authenticated: true, authMethod: 'session' };
    }

    return { authenticated: false };
  }

  function ensureAuthenticated(req: Request, res: Response, next: NextFunction) {
    const requestId = (req as any).requestId;
    const authResult = authenticateRequest(req);
    if (authResult.authenticated) {
      return next();
    }

    if (authResult.jwtAudienceError) {
      if (oauthConfig) {
        const resourceMetadataUrl = `${BASE_URL}/.well-known/oauth-protected-resource`;
        res.setHeader('WWW-Authenticate', [
          `Bearer realm="${BASE_URL}"`,
          'error="invalid_token"',
          'error_description="Token audience mismatch"',
          `resource_metadata="${resourceMetadataUrl}"`,
          'scope="mcp:tools"',
        ].join(', '));
        return res.status(401).json({
          error: 'invalid_token',
          error_description: 'Token audience mismatch',
          resource_metadata: resourceMetadataUrl,
          authorization_endpoint: `${BASE_URL}/auth/login`,
          scope: 'mcp:tools',
        });
      }
      res.setHeader('WWW-Authenticate', 'Bearer');
      return res.status(401).json({
        error: 'invalid_token',
        error_description: 'Token audience mismatch',
      });
    }

    if (oauthConfig) {
      const resourceMetadataUrl = `${BASE_URL}/.well-known/oauth-protected-resource`;
      log('debug', 'Sending 401 Unauthorized', { resource_metadata: resourceMetadataUrl }, requestId);
      res.setHeader('WWW-Authenticate', [
        `Bearer realm="${BASE_URL}"`,
        `resource_metadata="${resourceMetadataUrl}"`,
        'scope="mcp:tools"',
        'error="invalid_token"',
        'error_description="The access token is missing, expired, or invalid"',
      ].join(', '));
      return res.status(401).json({
        error: 'invalid_token',
        error_description: 'The access token is missing, expired, or invalid',
        resource_metadata: resourceMetadataUrl,
        authorization_endpoint: `${BASE_URL}/auth/login`,
        scope: 'mcp:tools',
      });
    }

    log('debug', 'Sending 401 Unauthorized (no OAuth)', undefined, requestId);
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({
      error: 'unauthorized',
      error_description: 'The access token is missing, expired, or invalid',
    });
  }

  // Initialize LogicMonitor client and handlers
  let lmClient: LogicMonitorClient | undefined = options.lmClient;
  let lmHandlers: LogicMonitorHandlers | undefined = options.lmHandlers;

  if (!lmClient && !lmHandlers) {
    if (LM_COMPANY && LM_BEARER_TOKEN) {
      lmClient = new LogicMonitorClient({
        company: LM_COMPANY,
        bearerToken: LM_BEARER_TOKEN,
        username: appConfig.lmUsername,
        password: appConfig.lmPassword,
        jsessionId: appConfig.lmJsessionId,
        logger: log,
      });
      lmHandlers = new LogicMonitorHandlers(lmClient, {
        collapseToolsLevel1: appConfig.collapseToolsLevel1,
        collapseToolsLevel2: appConfig.collapseToolsLevel2,
        readOnly: ONLY_READONLY_TOOLS,
        enableExperimentalTools: ENABLE_EXPERIMENTAL_TOOLS,
        enabledTools: appConfig.enabledTools,
      });
      log('info', 'LogicMonitor credentials configured for company: ' + LM_COMPANY);
    } else {
      log('warn', 'LM_COMPANY and LM_BEARER_TOKEN not set');
    }
  }

  if (ENABLE_EXPERIMENTAL_TOOLS) {
    log('warn', 'Experimental MCP tools enabled (unofficial LogicMonitor APIs; may change or stop working at any time)');
    const hasPortalAuth = Boolean(appConfig.lmJsessionId || (appConfig.lmUsername && appConfig.lmPassword));
    if (!hasPortalAuth) {
      log('warn', 'Experimental log tools (exp_search_logs, exp_translate_log_query) require LM_JSESSIONID or local LM_USERNAME + LM_PASSWORD');
    } else if (
      options.startBackgroundTasks &&
      lmClient &&
      appConfig.lmJsessionId &&
      appConfig.lmJsessionIdKeepaliveMinutes > 0
    ) {
      if (lmClient.startJsessionIdKeepalive(appConfig.lmJsessionIdKeepaliveMinutes)) {
        log('info', 'JSESSIONID idle keepalive enabled', {
          interval_minutes: appConfig.lmJsessionIdKeepaliveMinutes,
        });
      }
    }
  }

  // Resolve active tools via shared pipeline (readOnly, enabledTools, exp_ overrides, collapse)
  const resolved = resolveServerTools({
    readOnly: ONLY_READONLY_TOOLS,
    enableExperimentalTools: ENABLE_EXPERIMENTAL_TOOLS,
    enabledTools: appConfig.enabledTools,
    collapseToolsLevel1: appConfig.collapseToolsLevel1,
    collapseToolsLevel2: appConfig.collapseToolsLevel2,
  });
  const TOOLS: Tool[] = resolved.tools;
  const collapseRoutes = resolved.collapseRoutes;

  if (appConfig.enabledTools && appConfig.enabledTools.length > 0) {
    log('info', 'Filtered tools by enabled tools list', {
      original_count: resolved.candidateCount,
      filtered_count: resolved.preCollapseCount,
    });
    if (resolved.preCollapseCount === 0) {
      log('warn', 'No tools match the enabled tools list!');
    }
    if (resolved.unknownEnabledTools.length > 0) {
      log('warn', 'Unknown tools in enabled tools list', { unknown_tools: resolved.unknownEnabledTools });
    }
  }

  for (const override of resolved.overrides) {
    log('warn', `Disabled standard tool "${override.disabledTool}" because experimental tool "${override.experimentalTool}" is enabled`, {
      disabled_tool: override.disabledTool,
      experimental_tool: override.experimentalTool,
    });
  }

  if (appConfig.collapseToolsLevel1) {
    log('info', 'Collapsed tools', {
      level: appConfig.collapseToolsLevel2 ? 2 : 1,
      original_count: resolved.preCollapseCount,
      collapsed_count: TOOLS.length,
    });
  }

  // Home page
  app.get('/', (req: Request, res: Response) => {
    const isAuthenticated = typeof req.isAuthenticated === 'function' && req.isAuthenticated();
    const username = escapeHtml((req.user as any)?.username || 'unknown');
    const providerName = oauthConfig ? escapeHtml(oauthConfig.provider) : '';
    const providerDisplayName = providerName ? escapeHtml(providerName.charAt(0).toUpperCase() + providerName.slice(1)) : '';
    const escapedEndpointPath = escapeHtml(MCP_ENDPOINT_PATH);
    const escapedHost = escapeHtml(formattedHost);
    const escapedTransport = escapeHtml(TRANSPORT);

    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>LogicMonitor MCP Server</title>
        <style>
          body { font-family: system-ui, sans-serif; max-width: 800px; margin: 50px auto; padding: 20px; }
          .status { padding: 10px; border-radius: 5px; margin: 20px 0; }
          .authenticated { background: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
          .unauthenticated { background: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
          code { background: #f5f5f5; padding: 2px 6px; border-radius: 3px; }
          pre { background: #f5f5f5; padding: 15px; border-radius: 5px; overflow-x: auto; }
        </style>
      </head>
      <body>
        <h1>🌍 LogicMonitor MCP Server</h1>
        
        ${isAuthenticated ? `
          <div class="status authenticated">
            ✅ <strong>Authenticated</strong> as ${username}
            <br><br>
            ${oauthConfig ? '<a href="/logout">Logout</a>' : ''}
          </div>
          <h2>MCP Endpoint</h2>
          <p>MCP server ready at:</p>
          <pre>${protocolScheme}://${escapedHost}:${PORT}${escapedEndpointPath}/sse</pre>
        ` : `
          <div class="status unauthenticated">
            ⚠️ <strong>Not Authenticated</strong>
            <br><br>
            ${oauthConfig ? `<a href="/auth/login">Login with ${providerDisplayName}</a>` : 'Use Bearer token authentication'}
          </div>
        `}
        
        <h2>API Endpoints</h2>
        <ul>
          <li><code>GET /</code> - This page</li>
          ${oauthConfig ? `
          <li><code>GET /auth/login</code> - OAuth login</li>
          <li><code>GET /auth/callback</code> - OAuth callback</li>
          <li><code>GET /logout</code> - Logout</li>
          ` : ''}
          <li><code>GET /healthz</code> - Health check</li>
          <li><code>GET /health</code> - Detailed health</li>
          <li><code>GET ${escapedEndpointPath}/sse</code> - MCP SSE endpoint</li>
          ${TRANSPORT_MODE !== 'sse-only' ? `
          <li><code>POST ${escapedEndpointPath}</code> - MCP HTTP endpoint</li>
          <li><code>GET ${escapedEndpointPath}</code> - MCP HTTP SSE stream</li>
          <li><code>DELETE ${escapedEndpointPath}</code> - Terminate MCP HTTP session</li>
          ` : ''}
        </ul>
        
        ${isAuthenticated || !hasAuthentication ? `
        <h2>Configuration</h2>
        <p><strong>Transport:</strong> ${escapedTransport}</p>
        ${oauthConfig ? `<p><strong>OAuth:</strong> ${providerName}</p>` : ''}
        ${MCP_BEARER_TOKEN ? '<p><strong>Auth:</strong> Static Bearer Token</p>' : ''}
        <p><strong>Tools:</strong> ${TOOLS.length}${ONLY_READONLY_TOOLS ? ' (read-only)' : ''}</p>
        ` : ''}
      </body>
      </html>
    `);
  });

  if (oauthConfig && jwtValidator) {
    registerOAuthRoutes(app, {
      oauthConfig,
      baseUrl: BASE_URL,
      jwtValidator,
      authLimiter,
      loginLimiter,
      ensureAuthenticated,
      log,
      readOnly: ONLY_READONLY_TOOLS,
      useSecureCookies,
      onLogout: (sessionId) => {
        sessionScopes.delete(sessionId);
      },
    });
  }

  const mcpHandle = registerMcpRoutes(app, {
    appConfig,
    version: SERVER_VERSION,
    transportMode: TRANSPORT_MODE,
    endpointPath: MCP_ENDPOINT_PATH,
    tools: TOOLS,
    collapseRoutes,
    lmClient,
    lmHandlers,
    sessionScopes,
    authLimiter,
    ensureAuthenticated,
    log,
  });

  // Health & status endpoints
  app.get('/healthz', healthLimiter, (_req: Request, res: Response) => {
    res.status(200).send('ok');
  });

  app.get('/health', healthLimiter, (req: Request, res: Response) => {
    const auth = authenticateRequest(req);
    if (!auth.authenticated) {
      return res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
      });
    }

    const memoryUsage = process.memoryUsage();
    return res.json({
      status: 'healthy',
      version: SERVER_VERSION,
      uptime: process.uptime(),
      memory: {
        rss: memoryUsage.rss,
        heapTotal: memoryUsage.heapTotal,
        heapUsed: memoryUsage.heapUsed,
        external: memoryUsage.external,
        arrayBuffers: memoryUsage.arrayBuffers,
      },
      connections: mcpHandle.getActiveCounts(),
      timestamp: new Date().toISOString(),
      transport: {
        mode: TRANSPORT_MODE,
        http: TRANSPORT_MODE !== 'sse-only',
        sse: TRANSPORT_MODE !== 'http-only',
        stateless: appConfig.statelessHttp ?? true,
      },
    });
  });

  app.get('/status', healthLimiter, (req: Request, res: Response) => {
    const isAuthenticated = typeof req.isAuthenticated === 'function' && req.isAuthenticated();
    res.json({
      authenticated: isAuthenticated,
      user: isAuthenticated ? {
        username: (req.user as any)?.username,
        displayName: (req.user as any)?.displayName,
      } : null,
    });
  });

  app.use((err: Error & { type?: string; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === 'entity.too.large') {
      log('warn', 'Request payload too large', { error: err.message });
      return res.status(413).json({
        error: 'payload_too_large',
        error_description: 'Request body exceeds maximum allowed size',
      });
    }
    if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
      log('warn', 'Malformed JSON request body', { error: err.message });
      return res.status(400).json({
        error: 'invalid_json',
        error_description: 'Malformed JSON request body',
      });
    }
    log('error', 'Server error', { error: err.message });
    return res.status(500).json({ error: 'Internal server error' });
  });

  const cleanupTimers: NodeJS.Timeout[] = [];
  if (options.startBackgroundTasks) {
    if (oauthConfig && oauthConfig.tokenRefreshEnabled) {
      cleanupTimers.push(startPeriodicCleanup());
      log('info', 'Token refresh system initialized');
    }

    if (oauthConfig) {
      cleanupTimers.push(startOAuthCleanup());
      log('info', 'OAuth authorization server cleanup started');
    }
  }

  const cleanup = () => {
    lmClient?.stopJsessionIdKeepalive?.();
    for (const timer of cleanupTimers) {
      clearInterval(timer);
    }
    cleanupTimers.length = 0;
  };

  return {
    app,
    host: HOST,
    port: PORT,
    transportMode: TRANSPORT_MODE,
    hasAuthentication,
    tools: TOOLS,
    collapseRoutes,
    lmClient,
    lmHandlers,
    sessionScopes,
    mcpHandle,
    log,
    cleanup,
  };
}

export function runHttp(appConfig: ServerConfig, version: string): void {
  const ctx = createHttpApp(appConfig, version, { startBackgroundTasks: true });
  const { app, host: HOST, port: PORT, transportMode: TRANSPORT_MODE, hasAuthentication, tools: TOOLS, log } = ctx;
  const oauthConfig = appConfig.oauth;
  const MCP_BEARER_TOKEN = appConfig.mcpBearerToken;
  const ONLY_READONLY_TOOLS = appConfig.readOnly;
  const useTLS = !!(appConfig.tlsCertFile && appConfig.tlsKeyFile);

  let httpServer: { close: (cb?: () => void) => void; on: (event: string, cb: () => void) => void } | undefined;

  if (useTLS) {
    try {
      const tlsOptions = {
        cert: fs.readFileSync(appConfig.tlsCertFile!),
        key: fs.readFileSync(appConfig.tlsKeyFile!),
      };
      httpServer = https.createServer(tlsOptions, app).listen(PORT, HOST, () => {
        log('info', `LogicMonitor MCP Server v${version} running on https://${HOST}:${PORT}`);
        if (oauthConfig) log('info', `OAuth Provider: ${oauthConfig.provider}`);
        if (MCP_BEARER_TOKEN) log('info', 'Auth: Static Bearer Token');
        if (!hasAuthentication) log('warn', 'Auth: UNAUTHENTICATED ACCESS (no auth configured)');
        log('info', 'TLS: enabled');
      });
    } catch (error) {
      ctx.cleanup();
      log('error', 'Failed to start HTTPS server', {
        cert: appConfig.tlsCertFile,
        key: appConfig.tlsKeyFile,
        error: error instanceof Error ? error.message : String(error),
      });
      process.exit(1);
    }
  } else {
    httpServer = app.listen(PORT, HOST, () => {
      log('info', `LogicMonitor MCP Server v${version} running on http://${HOST}:${PORT}`);
      if (oauthConfig) log('info', `OAuth Provider: ${oauthConfig.provider}`);
      if (MCP_BEARER_TOKEN) log('info', 'Auth: Static Bearer Token');
      if (!hasAuthentication) log('warn', 'Auth: UNAUTHENTICATED ACCESS (no auth configured)');
      log('info', `Transport: ${appConfig.transport} (mode: ${TRANSPORT_MODE})`);
      log('info', `HTTP Session Mode: ${(appConfig.statelessHttp ?? true) ? 'stateless' : 'stateful'}`);
      log('info', `Tools: ${TOOLS.length}${ONLY_READONLY_TOOLS ? ' (read-only)' : ''}`);
    });
  }

  httpServer?.on('close', () => {
    ctx.cleanup();
  });

  const gracefulShutdown = (signal: string) => {
    log('info', `Received ${signal}, shutting down gracefully`);
    ctx.cleanup();
    if (httpServer) {
      httpServer.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    } else {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
}
