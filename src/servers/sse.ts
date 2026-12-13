/**
 * Legacy HTTP+SSE Transport Module
 *
 * Maintains backwards-compatible `/mcp/sse` + `/mcp/message` support on top of
 * MCP SDK v2's `Transport` interface (the SDK removed the legacy v1
 * `SSEServerTransport` class in v2 in favor of Streamable HTTP).
 */

import { Request, Response } from 'express';
import { JSONRPCMessage, Server, Transport } from '@modelcontextprotocol/server';
import crypto from 'crypto';

/**
 * Lightweight MCP legacy HTTP+SSE server transport implementing the v2
 * `Transport` interface.
 */
export class SSEServerTransport implements Transport {
  public readonly sessionId: string;
  public readonly ownerId?: string;
  public readonly serverSessionId?: string;
  private readonly _endpoint: string;
  private readonly _res: Response;
  private _started = false;
  private _closed = false;

  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  constructor(endpoint: string, res: Response, options?: { ownerId?: string; serverSessionId?: string }) {
    this._endpoint = endpoint;
    this._res = res;
    this.sessionId = crypto.randomUUID();
    this.ownerId = options?.ownerId;
    this.serverSessionId = options?.serverSessionId;
  }

  async start(): Promise<void> {
    if (this._started) {
      throw new Error('SSEServerTransport already started');
    }
    this._started = true;

    this._res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const separator = this._endpoint.includes('?') ? '&' : '?';
    this._res.write(`event: endpoint\ndata: ${this._endpoint}${separator}sessionId=${encodeURIComponent(this.sessionId)}\n\n`);

    this._res.on('close', () => {
      if (!this._closed) {
        this._closed = true;
        this.onclose?.();
      }
    });
  }

  async handlePostMessage(req: Request, res: Response, parsedBody?: unknown): Promise<void> {
    if (this._closed) {
      res.status(400).send('SSE connection closed');
      return;
    }

    let message: unknown;
    try {
      const raw = parsedBody !== undefined ? parsedBody : req.body;
      message = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!message || typeof message !== 'object') {
        throw new Error('Invalid JSON-RPC message');
      }
    } catch (error) {
      this.onerror?.(error instanceof Error ? error : new Error(String(error)));
      res.status(400).send('Invalid message');
      return;
    }

    res.status(202).send('Accepted');
    this.onmessage?.(message as JSONRPCMessage);
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this._closed || this._res.writableEnded) {
      throw new Error('SSE connection not established');
    }
    this._res.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
  }

  async close(): Promise<void> {
    if (this._closed) {
      return;
    }
    this._closed = true;
    if (!this._res.writableEnded) {
      this._res.end();
    }
    this.onclose?.();
  }
}

export interface SSEServerInfo {
  server: Server;
  cleanup: () => Promise<void>;
  startNotificationIntervals?: (sessionId?: string) => void;
}

export interface SSESessionCallbacks {
  onClose?: (sessionId: string) => void | Promise<void>;
  getSessionId?: (req: Request) => string;
  getOrCreateServer: (sessionId: string) => SSEServerInfo;
  messageEndpoint?: string;
  transports?: Map<string, SSEServerTransport>;
  ownerId?: string;
}

/**
 * Handles SSE connection requests with flexible session management
 *
 * @param req Express request
 * @param res Express response
 * @param callbacks Callbacks for session management
 */
export async function handleSSEConnection(
  req: Request,
  res: Response,
  callbacks: SSESessionCallbacks,
): Promise<void> {
  // Get session ID (allow custom logic or default to cryptographically strong UUID)
  const sessionId = callbacks.getSessionId
    ? callbacks.getSessionId(req)
    : (req.session as any)?.id || crypto.randomUUID();

  // Get or create server using callback
  const serverInfo = callbacks.getOrCreateServer(sessionId);

  // Create SSE transport bound to the authenticated owner
  const messageEndpoint = callbacks.messageEndpoint || '/mcp/message';
  const transport = new SSEServerTransport(messageEndpoint, res, {
    ownerId: callbacks.ownerId,
    serverSessionId: sessionId,
  });
  callbacks.transports?.set(transport.sessionId, transport);

  try {
    await serverInfo.server.connect(transport);
  } catch (error) {
    callbacks.transports?.delete(transport.sessionId);
    throw error;
  }

  // Start notification intervals if available
  if (serverInfo.startNotificationIntervals) {
    serverInfo.startNotificationIntervals(sessionId);
  }

  // Handle connection close
  req.on('close', async () => {
    callbacks.transports?.delete(transport.sessionId);

    // Call cleanup
    await serverInfo.cleanup();

    // Call onClose callback if provided
    if (callbacks.onClose) {
      await callbacks.onClose(sessionId);
    }
  });
}

/**
 * Routes incoming HTTP POST messages for an active SSE session to its SSEServerTransport.
 *
 * @param req Express request (expects `?sessionId=...` query parameter)
 * @param res Express response
 * @param transports Active SSE transports keyed by transport.sessionId
 */
export async function handleSSEMessage(
  req: Request,
  res: Response,
  transports: Map<string, SSEServerTransport>,
  options?: {
    requesterId?: string;
    onAuthorizedMessage?: (transport: SSEServerTransport) => void;
  },
): Promise<void> {
  const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
  if (!sessionId) {
    res.status(400).json({
      error: 'invalid_request',
      error_description: 'Missing sessionId query parameter',
    });
    return;
  }

  const transport = transports.get(sessionId);
  if (!transport) {
    res.status(404).json({
      error: 'session_not_found',
      error_description: 'No active SSE session found for the specified sessionId',
    });
    return;
  }

  if (transport.ownerId && options?.requesterId && transport.ownerId !== options.requesterId) {
    res.status(403).json({
      error: 'forbidden',
      error_description: 'SSE session belongs to a different authenticated principal',
    });
    return;
  }

  options?.onAuthorizedMessage?.(transport);
  await transport.handlePostMessage(req, res, req.body);
}
