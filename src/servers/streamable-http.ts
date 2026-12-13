/**
 * Streamable HTTP Transport Module (MCP SDK v2)
 *
 * - Default stateless mode uses v2 `createMcpHandler` (`@modelcontextprotocol/server`)
 *   adapted to Express/Node via `toNodeHandler` (`@modelcontextprotocol/node`).
 *   This natively serves both the 2026-07-28 protocol revision and 2025-era
 *   Streamable HTTP clients without in-memory HTTP session tracking.
 * - Optional stateful mode (`MCP_STATELESS_HTTP=false` / `--stateful-http`) uses
 *   `NodeStreamableHTTPServerTransport` (`@modelcontextprotocol/node`) with
 *   `Mcp-Session-Id` tracking and `InMemoryEventStore` resumability.
 */

import { Request, Response } from 'express';
import {
  AuthInfo,
  createMcpHandler,
  EventStore,
  isInitializeRequest,
  JSONRPCMessage,
  LATEST_PROTOCOL_VERSION,
  McpHttpHandler,
  McpRequestContext,
  PROTOCOL_VERSION_META_KEY,
  Server,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/server';
import {
  NodeStreamableHTTPServerTransport,
  toNodeHandler,
} from '@modelcontextprotocol/node';
import crypto from 'crypto';

const ISO_DATE_VERSION_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface InMemoryEventStoreOptions {
  /** Maximum number of events retained across all streams (FIFO eviction). Default: 10000. */
  maxEvents?: number;
  /** Maximum age of retained events in milliseconds. Default: 30 minutes. */
  ttlMs?: number;
}

/**
 * Bounded in-memory EventStore implementing MCP SDK v2's `EventStore` interface
 * for Streamable HTTP SSE resumability (`Last-Event-ID`) in stateful mode.
 *
 * Applies both a TTL and a maximum entry cap (FIFO eviction) so long-lived
 * stateful HTTP servers cannot leak memory unboundedly.
 */
export class InMemoryEventStore implements EventStore {
  private readonly events = new Map<
    string,
    { streamId: string; message: JSONRPCMessage; createdAt: number }
  >();
  private readonly maxEvents: number;
  private readonly ttlMs: number;
  private counter = 0;

  constructor(options: InMemoryEventStoreOptions = {}) {
    this.maxEvents = options.maxEvents ?? 10_000;
    this.ttlMs = options.ttlMs ?? 30 * 60 * 1000;
  }

  /** Number of currently stored events (for diagnostics/testing). */
  get size(): number {
    return this.events.size;
  }

  private prune(now: number = Date.now()): void {
    const cutoff = now - this.ttlMs;
    for (const [eventId, entry] of this.events) {
      if (entry.createdAt < cutoff) {
        this.events.delete(eventId);
      } else {
        // Insertion order is monotonic with createdAt
        break;
      }
    }
    while (this.events.size > this.maxEvents) {
      const oldestKey = this.events.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.events.delete(oldestKey);
    }
  }

  async storeEvent(streamId: string, message: JSONRPCMessage): Promise<string> {
    const now = Date.now();
    const eventId = `${streamId}_${++this.counter}_${crypto.randomBytes(4).toString('hex')}`;
    this.events.set(eventId, { streamId, message, createdAt: now });
    this.prune(now);
    return eventId;
  }

  async getStreamIdForEventId(eventId: string): Promise<string | undefined> {
    this.prune();
    return this.events.get(eventId)?.streamId;
  }

  async replayEventsAfter(
    lastEventId: string,
    { send }: { send: (eventId: string, message: JSONRPCMessage) => Promise<void> },
  ): Promise<string> {
    this.prune();
    const target = this.events.get(lastEventId);
    if (!target) {
      return '';
    }

    let found = false;
    for (const [eventId, entry] of this.events.entries()) {
      if (entry.streamId !== target.streamId) {
        continue;
      }
      if (eventId === lastEventId) {
        found = true;
        continue;
      }
      if (found) {
        await send(eventId, entry.message);
      }
    }

    return target.streamId;
  }
}

function hasModernProtocolEnvelope(body: unknown): boolean {
  if (!body || typeof body !== 'object') {
    return false;
  }
  const items = Array.isArray(body) ? body : [body];
  return items.some((item) => {
    if (!item || typeof item !== 'object') return false;
    const params = (item as Record<string, unknown>).params;
    if (!params || typeof params !== 'object') return false;
    const meta = (params as Record<string, unknown>)._meta;
    if (!meta || typeof meta !== 'object') return false;
    return PROTOCOL_VERSION_META_KEY in (meta as Record<string, unknown>);
  });
}

/**
 * Clamp newer `MCP-Protocol-Version` headers (e.g. `2026-07-28`) to the legacy
 * `LATEST_PROTOCOL_VERSION` ONLY when the request does NOT carry a modern
 * 2026-07-28 per-request `_meta` envelope. Modern 2026-07-28 requests pass
 * through untouched to `createMcpHandler`'s native 2026-07-28 engine, while
 * legacy clients that send a newer spec date header without an envelope still
 * succeed on the legacy path instead of failing with 400.
 *
 * Updates both `req.headers` and `req.rawHeaders` because Node/Web adapters
 * may read `rawHeaders`.
 */
function normalizeLegacyProtocolVersionHeader(req: Request, parsedBody?: unknown): void {
  if (hasModernProtocolEnvelope(parsedBody)) {
    return;
  }

  const raw = req.headers['mcp-protocol-version'];
  const version = Array.isArray(raw) ? raw[0] : raw;
  if (
    !version ||
    SUPPORTED_PROTOCOL_VERSIONS.includes(version) ||
    !ISO_DATE_VERSION_RE.test(version) ||
    version <= LATEST_PROTOCOL_VERSION
  ) {
    return;
  }

  req.headers['mcp-protocol-version'] = LATEST_PROTOCOL_VERSION;
  if (Array.isArray(req.rawHeaders)) {
    for (let i = 0; i < req.rawHeaders.length - 1; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === 'mcp-protocol-version') {
        req.rawHeaders[i + 1] = LATEST_PROTOCOL_VERSION;
      }
    }
  }
}

export interface StatelessHTTPHandlerOptions {
  createRequestServer: (ctx: McpRequestContext) => Server | Promise<Server>;
  onError?: (error: Error) => void;
}

export interface StatelessHTTPHandler {
  handleRequest: (req: Request, res: Response, authInfo?: AuthInfo) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Creates a reusable stateless Streamable HTTP handler backed by MCP SDK v2's
 * `createMcpHandler` + `toNodeHandler`. Supports both 2026-07-28 and 2025-era
 * clients with zero in-memory HTTP session state.
 */
export function createStatelessHTTPHandler(
  options: StatelessHTTPHandlerOptions,
): StatelessHTTPHandler {
  const mcpHandler: McpHttpHandler = createMcpHandler(
    (ctx) => options.createRequestServer(ctx),
    {
      legacy: 'stateless',
      onerror: options.onError,
    },
  );
  const nodeHandler = toNodeHandler(mcpHandler, {
    onerror: options.onError,
  });

  return {
    handleRequest: async (req: Request, res: Response, authInfo?: AuthInfo): Promise<void> => {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        res.status(405).json({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Method not allowed in stateless HTTP mode.',
          },
          id: null,
        });
        return;
      }

      let parsedBody: unknown;
      try {
        parsedBody = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      } catch {
        res.status(400).json({
          jsonrpc: '2.0',
          error: {
            code: -32700,
            message: 'Parse error: Invalid JSON',
          },
          id: null,
        });
        return;
      }

      normalizeLegacyProtocolVersionHeader(req, parsedBody);

      if (authInfo) {
        (req as Request & { auth?: AuthInfo }).auth = authInfo;
      }

      await nodeHandler(req, res, parsedBody);
    },
    close: () => mcpHandler.close(),
  };
}

export interface HTTPSessionInfo {
  server: Server;
  transport: NodeStreamableHTTPServerTransport;
  sessionId: string;
  cleanup: () => Promise<void>;
  /** Authenticated principal that created this session (prevents cross-user hijacking). */
  ownerId?: string;
  /** Timestamp (ms) of most recent activity on this session for idle eviction. */
  lastActivityAt?: number;
}

export interface HTTPSessionCallbacks {
  getSession: (sessionId: string) => HTTPSessionInfo | undefined;
  createSession: (sessionId: string) => { server: Server; cleanup: () => Promise<void> };
  onSessionInitialized?: (sessionId: string, sessionInfo: HTTPSessionInfo) => void | Promise<void>;
  onSessionNotFound?: (sessionId: string, method: string) => void;
  onSessionForbidden?: (sessionId: string, method: string) => void;
  onBeforeSessionRequest?: (sessionId: string, sessionInfo: HTTPSessionInfo) => void;
  onClose: (sessionId: string) => void | Promise<void>;
  eventStore?: EventStore;
  onError?: (error: Error, sessionId?: string) => void;
  /** Authenticated principal ID for this request. */
  ownerId?: string;
}

/**
 * Handles stateful Streamable HTTP requests (POST, GET, DELETE) for legacy
 * `Mcp-Session-Id` MCP sessions using `NodeStreamableHTTPServerTransport`.
 */
export async function handleHTTPRequest(
  req: Request,
  res: Response,
  callbacks: HTTPSessionCallbacks,
): Promise<void> {
  normalizeLegacyProtocolVersionHeader(req, req.method === 'POST' ? req.body : undefined);
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  if (sessionId) {
    const sessionInfo = callbacks.getSession(sessionId);
    if (!sessionInfo) {
      callbacks.onSessionNotFound?.(sessionId, req.method);
      res.status(404).json({
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: 'Session not found',
        },
        id: null,
      });
      return;
    }

    if (sessionInfo.ownerId && callbacks.ownerId && sessionInfo.ownerId !== callbacks.ownerId) {
      callbacks.onSessionForbidden?.(sessionId, req.method);
      res.status(403).json({
        jsonrpc: '2.0',
        error: {
          code: -32003,
          message: 'Forbidden: Session belongs to a different authenticated user',
        },
        id: null,
      });
      return;
    }

    sessionInfo.lastActivityAt = Date.now();
    callbacks.onBeforeSessionRequest?.(sessionId, sessionInfo);

    try {
      await sessionInfo.transport.handleRequest(
        req,
        res,
        req.method === 'POST' ? req.body : undefined,
      );
    } catch (error) {
      if (callbacks.onError && error instanceof Error) {
        callbacks.onError(error, sessionId);
      }
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal error',
          },
          id: null,
        });
      }
    }
    return;
  }

  // Without Mcp-Session-Id, only a POST initialize request can start a new session.
  if (req.method !== 'POST') {
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: Mcp-Session-Id header is required',
      },
      id: null,
    });
    return;
  }

  let parsedBody: unknown;
  try {
    parsedBody = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  } catch {
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32700,
        message: 'Parse error: Invalid JSON',
      },
      id: null,
    });
    return;
  }

  const isInit = Array.isArray(parsedBody)
    ? parsedBody.some(isInitializeRequest)
    : isInitializeRequest(parsedBody);

  if (!isInit) {
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: No valid session ID provided',
      },
      id: null,
    });
    return;
  }

  const newSessionId = crypto.randomUUID();
  const { server, cleanup } = callbacks.createSession(newSessionId);

  let closed = false;
  const closeSession = async () => {
    if (closed) return;
    closed = true;
    await cleanup();
    await callbacks.onClose(newSessionId);
  };

  let transport: NodeStreamableHTTPServerTransport;
  transport = new NodeStreamableHTTPServerTransport({
    sessionIdGenerator: () => newSessionId,
    eventStore: callbacks.eventStore,
    onsessioninitialized: async (sid) => {
      const info: HTTPSessionInfo = {
        server,
        transport,
        sessionId: sid,
        cleanup,
        ownerId: callbacks.ownerId,
        lastActivityAt: Date.now(),
      };
      if (callbacks.onSessionInitialized) {
        await callbacks.onSessionInitialized(sid, info);
      }
    },
    onsessionclosed: async () => {
      await closeSession();
    },
  });

  transport.onclose = () => {
    void closeSession();
  };

  transport.onerror = (error) => {
    callbacks.onError?.(error, newSessionId);
  };

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);

    // If initialization failed before a session was established (e.g. 406 Not Acceptable),
    // clean up the uninitialized server resources immediately.
    if (!transport.sessionId) {
      await closeSession();
    }
  } catch (error) {
    if (callbacks.onError && error instanceof Error) {
      callbacks.onError(error, newSessionId);
    }
    await closeSession();
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal error',
        },
        id: null,
      });
    }
  }
}
