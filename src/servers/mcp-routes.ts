/**
 * MCP Transport Mounts (SSE & Streamable HTTP) and Per-Session Server Factory
 */

import { Express, Request, Response, RequestHandler } from 'express';
import { Server, Tool } from '@modelcontextprotocol/server';
import crypto from 'crypto';
import { LogicMonitorClient } from '../api/client.js';
import { LogicMonitorHandlers } from '../api/handlers.js';
import { CollapsedToolRoute } from '../api/tools/collapse.js';
import { ScopeManager } from '../utils/core/scope-manager.js';
import { isMCPError } from '../utils/core/error-handler.js';
import { ServerConfig } from '../utils/core/cli-config.js';
import { createServer, formatToolErrorResult } from './server.js';
import { handleSSEConnection, handleSSEMessage, SSEServerTransport } from './sse.js';
import {
  createStatelessHTTPHandler,
  handleHTTPRequest,
  HTTPSessionInfo,
  InMemoryEventStore,
} from './streamable-http.js';
import { fingerprintId, LoggerFn } from './logger.js';

export const MAX_ACTIVE_MCP_SESSIONS = 1_000;
export const HTTP_SESSION_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes

export interface McpRoutesDeps {
  appConfig: ServerConfig;
  version: string;
  transportMode: 'http-only' | 'sse-only' | 'both';
  endpointPath: string;
  tools: Tool[];
  collapseRoutes?: Map<string, CollapsedToolRoute>;
  lmClient?: LogicMonitorClient;
  lmHandlers?: LogicMonitorHandlers;
  sessionScopes: Map<string, string>;
  authLimiter: RequestHandler;
  ensureAuthenticated: RequestHandler;
  log: LoggerFn;
  /** Maximum concurrent stateful HTTP + SSE sessions (default: 1000). */
  maxActiveSessions?: number;
  /** Idle TTL for stateful HTTP sessions in milliseconds (default: 30 minutes). */
  httpSessionIdleTtlMs?: number;
}

export interface McpRoutesHandle {
  getActiveCounts: () => { mcp: number; http: number };
}

function getRequesterPrincipalId(req: Request): string {
  const user = (req as any).user;
  if (user?.id !== undefined && user?.id !== null && String(user.id).length > 0) {
    return String(user.id);
  }
  if (user?.username) {
    return String(user.username);
  }
  return 'anonymous';
}

/**
 * Registers MCP SSE and Streamable HTTP endpoints and manages per-session
 * `Server` instances with scope validation, user-ownership binding, and error formatting.
 */
export function registerMcpRoutes(app: Express, deps: McpRoutesDeps): McpRoutesHandle {
  const {
    appConfig,
    version,
    transportMode,
    endpointPath,
    tools,
    collapseRoutes,
    lmClient,
    lmHandlers,
    sessionScopes,
    authLimiter,
    ensureAuthenticated,
    log,
    maxActiveSessions = MAX_ACTIVE_MCP_SESSIONS,
    httpSessionIdleTtlMs = HTTP_SESSION_IDLE_TTL_MS,
  } = deps;

  const mcpServers = new Map<string, { serverInstance: any; cleanup: () => Promise<void> }>();
  const httpSessions = new Map<string, HTTPSessionInfo>();
  const sseTransports = new Map<string, SSEServerTransport>();
  const eventStore = new InMemoryEventStore();

  function cleanupSessionMaps(sessionId: string) {
    mcpServers.delete(sessionId);
    sessionScopes.delete(sessionId);
  }

  function pruneIdleHttpSessions(): void {
    const cutoff = Date.now() - httpSessionIdleTtlMs;
    for (const [sid, info] of httpSessions.entries()) {
      if (info.lastActivityAt !== undefined && info.lastActivityAt < cutoff) {
        httpSessions.delete(sid);
        cleanupSessionMaps(sid);
        void info.cleanup().catch(() => {});
      }
    }
  }

  function createMCPServer(
    sessionId?: string,
    options?: { userScope?: string; silentCleanup?: boolean },
  ): { server: Server; cleanup: () => Promise<void> } {
    const initialUserScope =
      options?.userScope ?? (sessionId ? sessionScopes.get(sessionId) || 'mcp:tools' : 'mcp:tools');

    const { server, cleanup, startNotificationIntervals } = createServer({
      version,
      tools,
      lmClient,
      lmHandlers,
      sessionId,
      userScope: initialUserScope,
      enablePeriodicUpdates: false,
      silentCleanup: options?.silentCleanup,
    });

    if (sessionId) {
      mcpServers.set(sessionId, { serverInstance: { server, cleanup, startNotificationIntervals }, cleanup });
    }

    server.setRequestHandler('tools/call', async (request, ctx) => {
      const { name, arguments: args } = request.params;
      const progressToken = ctx.mcpReq._meta?.progressToken ?? request.params._meta?.progressToken;

      try {
        // Re-read the latest request scope from sessionScopes so scope changes on
        // subsequent requests in a stateful session take effect immediately.
        const effectiveUserScope =
          (sessionId ? sessionScopes.get(sessionId) : undefined) ?? initialUserScope;

        let scopedToolName = name;
        let scopedReadOnlyHint: boolean | undefined;
        if (collapseRoutes) {
          const route = collapseRoutes.get(name);
          if (route && typeof (args as Record<string, unknown> | undefined)?.operation === 'string') {
            const opRoute = route.operations.get((args as Record<string, unknown>).operation as string);
            if (opRoute) {
              scopedToolName = opRoute.toolName;
              scopedReadOnlyHint = opRoute.readOnly;
            }
          }
        }

        const scopeValidation = ScopeManager.validateToolScopes(
          scopedToolName,
          effectiveUserScope,
          scopedReadOnlyHint,
        );

        if (!scopeValidation.valid) {
          log('warn', 'Insufficient scope for tool execution', {
            tool: name,
            requiredScopes: scopeValidation.requiredScopes,
            missingScopes: scopeValidation.missingScopes,
          });

          const errorMessage = `Insufficient scope to execute tool "${name}". ` +
            `Missing scopes: ${ScopeManager.formatScopes(scopeValidation.missingScopes)}. ` +
            'Please re-authorize with additional permissions.';

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'insufficient_scope',
                  error_description: errorMessage,
                  tool: name,
                  required_scopes: scopeValidation.requiredScopes,
                  missing_scopes: scopeValidation.missingScopes,
                }, null, 2),
              },
            ],
            isError: true,
          };
        }

        if (!lmHandlers) {
          throw new Error('LogicMonitor credentials not configured.');
        }

        const progressCallback = progressToken !== undefined
          ? async (progress: number, total: number) => {
            try {
              await ctx.mcpReq.notify({
                method: 'notifications/progress',
                params: {
                  progressToken,
                  progress,
                  total,
                },
              });
            } catch (err) {
              log('debug', 'Progress notification error', { error: err });
            }
          }
          : undefined;

        log('debug', 'Executing tool', { tool: name, withProgress: progressToken !== undefined });
        const result = await lmHandlers.handleToolCall(name, args || {}, progressCallback);

        return {
          content: [
            {
              type: 'text',
              text: lmHandlers.formatResponse(result),
            },
          ],
        };
      } catch (error) {
        const formatted = formatToolErrorResult(name, error);
        if (!isMCPError(error)) {
          log('error', 'Tool execution error', {
            tool: name,
            error: error instanceof Error ? error.message : 'Unknown error occurred',
          });
        }
        return formatted;
      }
    });

    return { server, cleanup };
  }

  // Legacy SSE transport
  if (transportMode !== 'http-only') {
    const sseMessagePath = `${endpointPath}/message`;

    app.get(`${endpointPath}/sse`, authLimiter, ensureAuthenticated, async (req: Request, res: Response) => {
      pruneIdleHttpSessions();
      if (sseTransports.size + httpSessions.size >= maxActiveSessions) {
        res.status(503).json({
          error: 'service_unavailable',
          error_description: 'Maximum active MCP sessions reached',
        });
        return;
      }

      const username = (req.user as any)?.username;
      const ownerId = getRequesterPrincipalId(req);
      const tokenScope = (req as any)?.tokenScope as string | undefined;
      log('info', 'New MCP SSE connection', { username });

      await handleSSEConnection(req, res, {
        messageEndpoint: sseMessagePath,
        transports: sseTransports,
        ownerId,
        getSessionId: () => crypto.randomUUID(),
        getOrCreateServer: (sessionId) => {
          if (tokenScope) {
            sessionScopes.set(sessionId, tokenScope);
          }
          let serverInfo = mcpServers.get(sessionId);
          if (!serverInfo) {
            createMCPServer(sessionId);
            serverInfo = mcpServers.get(sessionId)!;
          }
          return {
            server: serverInfo.serverInstance.server,
            cleanup: serverInfo.cleanup,
            startNotificationIntervals: serverInfo.serverInstance.startNotificationIntervals,
          };
        },
        onClose: async (sessionId) => {
          log('info', 'MCP SSE connection closed', { username, sessionTag: fingerprintId(sessionId) });
          cleanupSessionMaps(sessionId);
        },
      });
    });

    app.post(sseMessagePath, authLimiter, ensureAuthenticated, async (req: Request, res: Response) => {
      const requesterId = getRequesterPrincipalId(req);
      const tokenScope = (req as any)?.tokenScope as string | undefined;
      await handleSSEMessage(req, res, sseTransports, {
        requesterId,
        onAuthorizedMessage: (transport) => {
          if (transport.serverSessionId && tokenScope) {
            sessionScopes.set(transport.serverSessionId, tokenScope);
          }
        },
      });
    });
  }

  // Streamable HTTP transport
  if (transportMode !== 'sse-only') {
    const isStateless = appConfig.statelessHttp ?? true;
    const statelessHandler = isStateless
      ? createStatelessHTTPHandler({
        createRequestServer: (ctx) => {
          const userScope =
            (ctx.authInfo?.extra?.userScope as string | undefined) ??
            ctx.authInfo?.scopes?.join(' ') ??
            'mcp:tools';
          return createMCPServer(undefined, {
            userScope,
            silentCleanup: true,
          }).server;
        },
        onError: (error) => {
          log('error', 'Error handling stateless MCP HTTP request', {
            error: error.message,
          });
        },
      })
      : undefined;

    const handleStreamableHttp = async (req: Request, res: Response) => {
      const username = (req.user as any)?.username;
      const ownerId = getRequesterPrincipalId(req);
      const tokenScope = (req as any)?.tokenScope as string | undefined;
      const reqSessionId = req.headers['mcp-session-id'] as string | undefined;
      log('debug', 'MCP HTTP request', {
        method: req.method,
        username,
        sessionTag: fingerprintId(reqSessionId),
        stateless: isStateless,
      });

      if (statelessHandler) {
        const effectiveScope = tokenScope || 'mcp:tools';
        await statelessHandler.handleRequest(req, res, {
          token: '',
          clientId: username || 'anonymous',
          scopes: ScopeManager.parseScopes(effectiveScope),
          extra: { userScope: effectiveScope },
        });
        return;
      }

      pruneIdleHttpSessions();
      if (!reqSessionId && sseTransports.size + httpSessions.size >= maxActiveSessions) {
        res.status(503).json({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Service Unavailable: Maximum active MCP sessions reached',
          },
          id: null,
        });
        return;
      }

      if (req.method === 'DELETE' && reqSessionId) {
        log('info', 'MCP HTTP session termination requested by client (DELETE)', {
          username,
          sessionTag: fingerprintId(reqSessionId),
        });
      }

      await handleHTTPRequest(req, res, {
        ownerId,
        getSession: (sessionId) => httpSessions.get(sessionId),
        createSession: (sessionId) => {
          log('debug', 'Creating new MCP HTTP session', { username, sessionTag: fingerprintId(sessionId) });
          if (tokenScope) {
            sessionScopes.set(sessionId, tokenScope);
          }
          return createMCPServer(sessionId);
        },
        onSessionInitialized: (sessionId, sessionInfo) => {
          httpSessions.set(sessionId, sessionInfo);
          log('info', 'MCP HTTP session initialized', { username, sessionTag: fingerprintId(sessionId) });
        },
        onBeforeSessionRequest: (sessionId) => {
          if (tokenScope) {
            sessionScopes.set(sessionId, tokenScope);
          }
        },
        onSessionForbidden: (sessionId, method) => {
          log('warn', 'Blocked cross-user MCP HTTP session access (403)', {
            method,
            username,
            sessionTag: fingerprintId(sessionId),
          });
        },
        onSessionNotFound: (sessionId, method) => {
          log('warn', 'MCP HTTP session not found (404)', {
            method,
            username,
            sessionTag: fingerprintId(sessionId),
          });
        },
        onClose: async (sessionId) => {
          log('info', 'MCP HTTP session terminated', { username, sessionTag: fingerprintId(sessionId) });
          httpSessions.delete(sessionId);
          cleanupSessionMaps(sessionId);
        },
        eventStore,
        onError: (error, sessionId) => {
          log('error', 'Error handling MCP HTTP request', {
            error: error.message,
            sessionTag: fingerprintId(sessionId),
            username,
          });
        },
      });
    };

    app.post(endpointPath, authLimiter, ensureAuthenticated, handleStreamableHttp);
    app.get(endpointPath, authLimiter, ensureAuthenticated, handleStreamableHttp);
    app.delete(endpointPath, authLimiter, ensureAuthenticated, handleStreamableHttp);
  }

  return {
    getActiveCounts: () => ({
      mcp: mcpServers.size,
      http: httpSessions.size,
    }),
  };
}
