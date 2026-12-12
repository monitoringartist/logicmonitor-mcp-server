/**
 * Tests for `createHttpApp`, `timingSafeStringEqual`, `BoundedTTLMap`, and
 * bounded `InMemoryEventStore` (`src/servers/run-http.ts`, `src/servers/streamable-http.ts`).
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import http from 'http';
import {
  createHttpApp,
  timingSafeStringEqual,
  BoundedTTLMap,
} from './run-http.js';
import { InMemoryEventStore } from './streamable-http.js';
import { ServerConfig } from '../utils/core/cli-config.js';
import { createMockClient } from '../api/fixtures-helpers.js';
import { LogicMonitorHandlers } from '../api/handlers.js';

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    transport: 'streamable-http',
    address: '127.0.0.1:0',
    endpointPath: '/mcp',
    statelessHttp: true,
    debug: false,
    logFormat: 'json',
    logLevel: 'error',
    readOnly: true,
    enableExperimentalTools: false,
    collapseToolsLevel1: false,
    collapseToolsLevel2: false,
    lmCompany: 'acme',
    lmBearerToken: 'lm-token',
    lmJsessionIdKeepaliveMinutes: 15,
    mcpBearerToken: 'secret-mcp-token-123',
    allowUnauthenticated: false,
    ...overrides,
  };
}

async function startServer(app: http.RequestListener): Promise<{ server: http.Server; baseUrl: string }> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('HTTP server security & app factory', () => {
  const originalTrustProxy = process.env.EXPRESS_TRUST_PROXY;

  afterEach(() => {
    if (originalTrustProxy === undefined) {
      delete process.env.EXPRESS_TRUST_PROXY;
    } else {
      process.env.EXPRESS_TRUST_PROXY = originalTrustProxy;
    }
  });

  describe('timingSafeStringEqual', () => {
    it('returns true for identical strings and false for mismatched lengths or contents', () => {
      expect(timingSafeStringEqual('abc123', 'abc123')).toBe(true);
      expect(timingSafeStringEqual('abc123', 'abc124')).toBe(false);
      expect(timingSafeStringEqual('short', 'much-longer-token')).toBe(false);
      expect(timingSafeStringEqual('', '')).toBe(true);
    });
  });

  describe('BoundedTTLMap', () => {
    it('enforces maxEntries via FIFO eviction and expires entries past ttlMs', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      try {
        const map = new BoundedTTLMap<string, string>(2, 1000);
        map.set('a', '1');
        map.set('b', '2');
        map.set('c', '3');

        expect(map.size).toBe(2);
        expect(map.get('a')).toBeUndefined();
        expect(map.get('b')).toBe('2');
        expect(map.get('c')).toBe('3');

        // Refreshing an existing key keeps size bounded
        map.set('b', '2-updated');
        expect(map.size).toBe(2);
        expect(map.get('b')).toBe('2-updated');

        // Advance past TTL -> entries expire on read
        jest.advanceTimersByTime(1500);
        expect(map.get('b')).toBeUndefined();
        expect(map.get('c')).toBeUndefined();

        map.set('d', '4');
        expect(map.delete('d')).toBe(true);
        map.set('e', '5');
        map.clear();
        expect(map.size).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('InMemoryEventStore bounds', () => {
    it('evicts oldest events beyond maxEvents and drops expired events past ttlMs', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      try {
        const store = new InMemoryEventStore({ maxEvents: 2, ttlMs: 1000 });
        const id1 = await store.storeEvent('s1', { jsonrpc: '2.0', method: 'a' } as any);
        const id2 = await store.storeEvent('s1', { jsonrpc: '2.0', method: 'b' } as any);
        const id3 = await store.storeEvent('s1', { jsonrpc: '2.0', method: 'c' } as any);

        expect(store.size).toBe(2);
        expect(await store.getStreamIdForEventId(id1)).toBeUndefined();
        expect(await store.getStreamIdForEventId(id2)).toBe('s1');
        expect(await store.getStreamIdForEventId(id3)).toBe('s1');

        const replayed: string[] = [];
        await store.replayEventsAfter(id2, {
          send: async (eid) => {
            replayed.push(eid);
          },
        });
        expect(replayed).toEqual([id3]);

        // Expire remaining entries
        jest.advanceTimersByTime(1500);
        expect(await store.getStreamIdForEventId(id3)).toBeUndefined();
        expect(store.size).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('createHttpApp', () => {
    it('configures trust proxy, serves health/status/home, enforces Bearer auth, and returns 400 on malformed JSON', async () => {
      delete process.env.EXPRESS_TRUST_PROXY;
      const logs: Array<{ level: string; message: string; data?: any }> = [];
      const mockClient = createMockClient();
      const handlers = new LogicMonitorHandlers(mockClient, { readOnly: true });

      const ctx = createHttpApp(makeConfig(), '1.0.0-test', {
        lmClient: mockClient,
        lmHandlers: handlers,
        log: (level, message, data) => logs.push({ level, message, data }),
        startBackgroundTasks: false,
      });

      expect(ctx.app.get('trust proxy')).toBe('loopback, linklocal, uniquelocal');

      const { server, baseUrl } = await startServer(ctx.app);
      try {
        // Healthz + Health (minimal when unauthenticated, detailed when authenticated) + Home + Status
        const hz = await fetch(`${baseUrl}/healthz`);
        expect(hz.status).toBe(200);
        expect(hz.headers.get('x-content-type-options')).toBe('nosniff');
        expect(hz.headers.get('x-frame-options')).toBe('DENY');
        expect(hz.headers.get('referrer-policy')).toBe('no-referrer');
        expect(await hz.text()).toBe('ok');

        const unauthHealth = await fetch(`${baseUrl}/health`);
        expect(unauthHealth.status).toBe(200);
        const unauthHealthBody = await unauthHealth.json() as any;
        expect(unauthHealthBody.status).toBe('healthy');
        expect(unauthHealthBody.memory).toBeUndefined();
        expect(unauthHealthBody.connections).toBeUndefined();
        expect(unauthHealthBody.version).toBeUndefined();

        const authHealth = await fetch(`${baseUrl}/health`, {
          headers: { Authorization: 'Bearer secret-mcp-token-123' },
        });
        expect(authHealth.status).toBe(200);
        const healthBody = await authHealth.json() as any;
        expect(healthBody.status).toBe('healthy');
        expect(healthBody.transport.stateless).toBe(true);
        expect(healthBody.memory).toBeDefined();

        // Disallowed Origin on /mcp -> 403 Forbidden (not 500)
        const evilOrigin = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://evil.example',
            'Authorization': 'Bearer secret-mcp-token-123',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        });
        expect(evilOrigin.status).toBe(403);
        expect((await evilOrigin.json() as any).error).toBe('origin_not_allowed');

        // Disallowed Host header (DNS rebinding) -> 403 Forbidden
        const evilHostStatus = await new Promise<number>((resolve, reject) => {
          const parsed = new URL(baseUrl);
          const req = http.request(
            {
              hostname: parsed.hostname,
              port: Number(parsed.port),
              path: '/healthz',
              method: 'GET',
              headers: { Host: 'rebind.attacker.example:3000' },
            },
            (res) => {
              res.resume();
              resolve(res.statusCode || 0);
            },
          );
          req.on('error', reject);
          req.end();
        });
        expect(evilHostStatus).toBe(403);

        const status = await fetch(`${baseUrl}/status`);
        expect(status.status).toBe(200);
        expect(await status.json()).toEqual({ authenticated: false, user: null });

        const home = await fetch(`${baseUrl}/`);
        expect(home.status).toBe(200);
        expect(await home.text()).toContain('LogicMonitor MCP Server');

        // Missing or wrong Bearer token -> 401
        const unauth = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        expect(unauth.status).toBe(401);

        const wrongTok = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer wrong-token',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        expect(wrongTok.status).toBe(401);

        // Malformed JSON -> 400 (NOT 500)
        const badJson = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer secret-mcp-token-123',
          },
          body: '{"broken":',
        });
        expect(badJson.status).toBe(400);
        expect((await badJson.json() as any).error).toBe('invalid_json');

        // Valid static Bearer token in read-only mode rejects write tools (scope & readOnly enforcement)
        const writeCall = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'Authorization': 'Bearer secret-mcp-token-123',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'delete_resource', arguments: { deviceId: 1 } },
          }),
        });
        expect(writeCall.status).toBe(200);
        const text = await writeCall.text();
        expect(text).toContain('insufficient_scope');
        expect(mockClient.deleteDevice).not.toHaveBeenCalled();
      } finally {
        ctx.cleanup();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('logs startup disablement of shadowed standard tools when experimental tools are enabled', () => {
      process.env.EXPRESS_TRUST_PROXY = '1';
      const logs: Array<{ level: string; message: string; data?: any }> = [];
      const mockClient = createMockClient();

      const ctx = createHttpApp(
        makeConfig({
          enableExperimentalTools: true,
          lmJsessionId: 'TESTJSESSIONID',
          enabledTools: ['exp_search_logs', 'search_logs', 'nonexistent_tool'],
        }),
        '1.0.0-test',
        {
          lmClient: mockClient,
          lmHandlers: new LogicMonitorHandlers(mockClient, {
            readOnly: true,
            enableExperimentalTools: true,
            enabledTools: ['exp_search_logs', 'search_logs', 'nonexistent_tool'],
          }),
          log: (level, message, data) => logs.push({ level, message, data }),
          startBackgroundTasks: false,
        },
      );

      expect(ctx.app.get('trust proxy')).toBe(1);
      expect(ctx.tools.map(t => t.name)).toEqual(['exp_search_logs']);
      expect(logs.some(l => l.message.includes('Disabled standard tool "search_logs"'))).toBe(true);
      expect(logs.some(l => l.message.includes('Unknown tools in enabled tools list'))).toBe(true);
      ctx.cleanup();
    });
  });
});
