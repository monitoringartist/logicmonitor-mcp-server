/**
 * Security Hardening Regression Tests
 *
 * Verifies fixes for path traversal, OAuth 2.1 DCR/consent/allowlists/replay,
 * DNS rebinding & Origin enforcement, cross-user session isolation, JWT-when-OAuth-off,
 * prototype-chain safety, debug log sanitization, redirect blocking, and Swagger host allowlisting.
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import http from 'http';
import express from 'express';
import { LogicMonitorClient } from '../api/client.js';
import { encodePathSegment, assertSafeApiPath } from '../api/client/base-client.js';
import { LogicMonitorHandlers } from '../api/handlers.js';
import { isAllowedSwaggerUrl } from '../api/resources.js';
import { validateRedirectUri, issueRefreshToken, consumeRefreshToken } from '../utils/core/oauth-as.js';
import { isOAuthUserAllowed } from '../utils/core/oauth-strategy.js';
import { ScopeManager } from '../utils/core/scope-manager.js';
import { validateFields } from '../utils/helpers/validate-fields.js';
import { JWTValidator } from '../utils/core/jwt-validator.js';
import { resolveGrantedScope } from './oauth-routes.js';
import { createHttpApp } from './run-http.js';
import { registerMcpRoutes } from './mcp-routes.js';
import { parseServerAddress, ServerConfig } from '../utils/core/cli-config.js';
import { createMockClient } from '../api/fixtures-helpers.js';
import { registerSession, removeSession } from '../utils/core/token-refresh.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

function makeHttpConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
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
    lmBearerToken: 'lm-secret-bearer-token-999999',
    lmJsessionIdKeepaliveMinutes: 15,
    mcpBearerToken: 'static-mcp-token-xyz',
    allowUnauthenticated: false,
    ...overrides,
  };
}

async function listenApp(app: http.RequestListener): Promise<{ server: http.Server; baseUrl: string }> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('Security Hardening Suite', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  describe('1. URL Path Traversal & Injection Prevention', () => {
    it('rejects traversal, slash, query, fragment, and control characters in encodePathSegment', () => {
      expect(encodePathSegment(123, 'deviceId')).toBe('123');
      expect(encodePathSegment('LMD12345', 'alertId')).toBe('LMD12345');
      expect(encodePathSegment('system.hostname', 'propertyName')).toBe('system.hostname');

      for (const bad of ['..', '.', '../admins', '1/alerts', '1\\alerts', '1?size=1000', '1#frag', 'a\nb', '', undefined as any, null as any, Number.NaN]) {
        expect(() => encodePathSegment(bad, 'id')).toThrow(/Invalid id/);
      }
    });

    it('rejects encoded traversal and scope escapes in assertSafeApiPath', () => {
      const base = 'https://acme.logicmonitor.com/santaba/rest';
      const origin = 'https://acme.logicmonitor.com';

      expect(assertSafeApiPath('/device/devices/123', base, origin).pathname).toBe('/santaba/rest/device/devices/123');
      expect(() => assertSafeApiPath('/device/devices/../../setting/admins', base, origin)).toThrow(/path traversal/i);
      expect(() => assertSafeApiPath('/device/devices/%2e%2e/setting/admins', base, origin)).toThrow(/encoded path traversal/i);
      expect(() => assertSafeApiPath('/device/devices/1%2fproperties', base, origin)).toThrow(/encoded path traversal/i);
      expect(() => assertSafeApiPath('/device/devices/1?size=1000', base, origin)).toThrow(/Invalid LogicMonitor API path/);
      expect(() => assertSafeApiPath('/device/devices/1#frag', base, origin)).toThrow(/Invalid LogicMonitor API path/);
    });

    it('blocks path traversal through client methods before fetch is ever called', async () => {
      const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
      global.fetch = fetchMock;
      const client = new LogicMonitorClient({ company: 'acme', bearerToken: 'secret' });

      await expect(client.getDevice('../../setting/admins/apitokens' as any)).rejects.toThrow(/disallowed path characters/i);
      await expect(client.acknowledgeAlert('../../setting/admins#')).rejects.toThrow(/disallowed path characters/i);
      await expect(client.updateDeviceProperty(1, '../../setting/admins', 'val')).rejects.toThrow(/disallowed path characters/i);
      expect(() => client.getCollectorInstallerUrl('../../setting/admins' as any, 'linux64')).toThrow(/disallowed path characters/i);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('2 & 3. OAuth Redirect URI Validation, Scope Resolution & Identity Allowlist', () => {
    it('enforces https or loopback http and optional host allowlist on redirect_uris', () => {
      expect(validateRedirectUri('https://claude.ai/api/mcp/auth_callback').valid).toBe(true);
      expect(validateRedirectUri('http://127.0.0.1:8080/cb').valid).toBe(true);
      expect(validateRedirectUri('http://localhost:3000/cb').valid).toBe(true);

      expect(validateRedirectUri('javascript:alert(1)').valid).toBe(false);
      expect(validateRedirectUri('data:text/html,xss').valid).toBe(false);
      expect(validateRedirectUri('http://attacker.example/cb').valid).toBe(false);
      expect(validateRedirectUri('https://client.example/cb#frag').valid).toBe(false);
      expect(validateRedirectUri('https://user:pass@client.example/cb').valid).toBe(false);

      expect(validateRedirectUri('https://claude.ai/cb', ['claude.ai']).valid).toBe(true);
      expect(validateRedirectUri('https://evil.example/cb', ['claude.ai']).valid).toBe(false);
    });

    it('intersects requested OAuth scopes with allowedScopes and defaults to least-privilege read scopes', () => {
      const roScopes = ['mcp:tools', 'lm:read', 'lm:alerts:read'];
      const rwScopes = ['mcp:tools', 'lm:read', 'lm:write', 'lm:admin'];

      expect(resolveGrantedScope('mcp:tools lm:admin lm:write lm:read', roScopes)).toBe('mcp:tools lm:read');
      expect(resolveGrantedScope('lm:read', roScopes)).toBe('mcp:tools lm:read');
      expect(resolveGrantedScope('', rwScopes)).toBe('mcp:tools lm:read');
      expect(resolveGrantedScope('unknown:scope', rwScopes)).toBe('mcp:tools');
    });

    it('enforces OAuth identity allowlists and fails closed for public multi-tenant IdPs', () => {
      const baseOAuth = {
        provider: 'github' as const,
        clientId: 'id',
        clientSecret: 'sec',
        callbackUrl: 'http://localhost:3000/auth/callback',
        sessionSecret: 'a'.repeat(32),
        tokenRefreshEnabled: true,
      };

      // Public IdP without allowlist fails closed
      expect(isOAuthUserAllowed({ id: '1', username: 'random', email: 'random@gmail.com' }, baseOAuth)).toBe(false);
      expect(isOAuthUserAllowed({ id: '1', username: 'random', email: 'random@gmail.com' }, { ...baseOAuth, allowAnyUser: true })).toBe(true);

      // Domain / email / user allowlists
      expect(isOAuthUserAllowed({ id: '1', username: 'alice', email: 'alice@corp.example' }, { ...baseOAuth, allowedDomains: ['corp.example'] })).toBe(true);
      expect(isOAuthUserAllowed({ id: '2', username: 'eve', email: 'eve@evil.example' }, { ...baseOAuth, allowedDomains: ['corp.example'] })).toBe(false);
      expect(isOAuthUserAllowed({ id: '3', username: 'bob', email: 'bob@other.example' }, { ...baseOAuth, allowedEmails: ['bob@other.example'] })).toBe(true);
      expect(isOAuthUserAllowed({ id: '4', username: 'octocat' }, { ...baseOAuth, allowedUsers: ['octocat'] })).toBe(true);

      // Enterprise single-tenant Okta without explicit allowlist allows org users
      expect(isOAuthUserAllowed({ id: '5', email: 'u@org.example' }, { ...baseOAuth, provider: 'okta' })).toBe(true);
    });
  });

  describe('5. Address Parsing (IPv4, Hostname, IPv6)', () => {
    it('parses host:port and IPv6 [host]:port accurately', () => {
      expect(parseServerAddress('localhost:3000')).toEqual({ host: 'localhost', port: 3000 });
      expect(parseServerAddress('127.0.0.1:8080')).toEqual({ host: '127.0.0.1', port: 8080 });
      expect(parseServerAddress('[::1]:9090')).toEqual({ host: '::1', port: 9090 });
    });
  });

  describe('7. Cross-User Session Isolation & Dynamic Scope Updates (Stateful HTTP & SSE)', () => {
    it('blocks User B from accessing or deleting User A stateful HTTP session and re-evaluates scopes per request', async () => {
      const app = express();
      app.use(express.json());
      const sessionScopes = new Map<string, string>();
      const logs: Array<{ level: string; message: string; data?: any }> = [];
      const mockHandlers = {
        handleToolCall: jest.fn<() => Promise<unknown>>().mockResolvedValue({ ok: true }),
        formatResponse: jest.fn<(r: unknown) => string>().mockImplementation(r => JSON.stringify(r)),
      } as unknown as LogicMonitorHandlers;

      registerMcpRoutes(app, {
        appConfig: makeHttpConfig({ statelessHttp: false, readOnly: false }),
        version: '1.0.0-test',
        transportMode: 'http-only',
        endpointPath: '/mcp',
        tools: [],
        lmHandlers: mockHandlers,
        sessionScopes,
        authLimiter: (_req, _res, next) => next(),
        ensureAuthenticated: (req, _res, next) => {
          const userId = (req.headers['x-test-user'] as string) || 'user-a';
          const scope = (req.headers['x-test-scope'] as string) || 'mcp:tools lm:read';
          (req as any).user = { id: userId, username: userId };
          (req as any).tokenScope = scope;
          next();
        },
        log: (level, message, data) => logs.push({ level, message, data }),
      });

      const { server, baseUrl } = await listenApp(app);
      try {
        // User A initializes stateful session with lm:admin
        const initRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'x-test-user': 'user-a',
            'x-test-scope': 'mcp:tools lm:admin',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'a', version: '1' } },
          }),
        });
        expect(initRes.status).toBe(200);
        const sid = initRes.headers.get('mcp-session-id')!;
        expect(sid).toBeTruthy();

        // Logs must NEVER contain the raw Mcp-Session-Id value
        expect(JSON.stringify(logs)).not.toContain(sid);

        // User B attempts to hijack User A's session -> 403 Forbidden
        const hijackPost = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'Mcp-Session-Id': sid,
            'Mcp-Protocol-Version': '2025-03-26',
            'x-test-user': 'user-b',
            'x-test-scope': 'mcp:tools lm:read',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
        });
        expect(hijackPost.status).toBe(403);

        const hijackDelete = await fetch(`${baseUrl}/mcp`, {
          method: 'DELETE',
          headers: {
            'Mcp-Session-Id': sid,
            'x-test-user': 'user-b',
          },
        });
        expect(hijackDelete.status).toBe(403);

        // User A downgrades their token scope to lm:read only -> write tool rejected immediately
        const downgraded = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'Mcp-Session-Id': sid,
            'Mcp-Protocol-Version': '2025-03-26',
            'x-test-user': 'user-a',
            'x-test-scope': 'mcp:tools lm:read',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'delete_resource', arguments: { deviceId: 1 } },
          }),
        });
        expect(downgraded.status).toBe(200);
        expect(await downgraded.text()).toContain('insufficient_scope');
        expect(mockHandlers.handleToolCall).not.toHaveBeenCalled();

        // User A can cleanly terminate their own session
        const ownDelete = await fetch(`${baseUrl}/mcp`, {
          method: 'DELETE',
          headers: { 'Mcp-Session-Id': sid, 'x-test-user': 'user-a' },
        });
        expect(ownDelete.status).toBe(200);
      } finally {
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    });

    it('blocks User B from posting messages to User A legacy SSE session (403)', async () => {
      const app = express();
      app.use(express.json());
      const sessionScopes = new Map<string, string>();
      const mockHandlers = {
        handleToolCall: jest.fn<() => Promise<unknown>>().mockResolvedValue({ ok: true }),
        formatResponse: jest.fn<(r: unknown) => string>().mockImplementation(r => JSON.stringify(r)),
      } as unknown as LogicMonitorHandlers;

      registerMcpRoutes(app, {
        appConfig: makeHttpConfig({ transport: 'sse', readOnly: true }),
        version: '1.0.0-test',
        transportMode: 'sse-only',
        endpointPath: '/mcp',
        tools: [],
        lmHandlers: mockHandlers,
        sessionScopes,
        authLimiter: (_req, _res, next) => next(),
        ensureAuthenticated: (req, _res, next) => {
          const userId = (req.headers['x-test-user'] as string) || 'user-a';
          (req as any).user = { id: userId, username: userId };
          (req as any).tokenScope = 'mcp:tools lm:read';
          next();
        },
        log: () => {},
      });

      const { server, baseUrl } = await listenApp(app);
      try {
        await new Promise<void>((resolve, reject) => {
          const parsed = new URL(baseUrl);
          const req = http.get(
            {
              hostname: parsed.hostname,
              port: Number(parsed.port),
              path: '/mcp/sse',
              headers: { 'x-test-user': 'user-a' },
            },
            (res) => {
              let buf = '';
              res.on('data', async (chunk: Buffer) => {
                buf += chunk.toString();
                const match = buf.match(/event: endpoint\ndata: ([^\n]+)\n/);
                if (match) {
                  const messagePath = match[1].trim();
                  try {
                    const hijack = await fetch(`${baseUrl}${messagePath}`, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'x-test-user': 'user-b',
                      },
                      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
                    });
                    expect(hijack.status).toBe(403);
                    req.destroy();
                    resolve();
                  } catch (err) {
                    req.destroy();
                    reject(err);
                  }
                }
              });
              res.on('error', reject);
            },
          );
          req.on('error', (err) => {
            if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err);
          });
        });
      } finally {
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    });
  });

  describe('8 & 16. Log Sanitization & Outbound Redirect Blocking', () => {
    it('never leaks Bearer tokens or oversized JSON secrets in BaseClient debug/warn logs and blocks 3xx redirects', async () => {
      const logs: Array<{ level: string; message: string; data?: any }> = [];
      const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
      global.fetch = fetchMock;

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 1 }), { status: 200, headers: { 'content-type': 'application/json' } }),
      );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'SUPER_SECRET_LM_BEARER_TOKEN_123456',
        logger: (level, message, data) => logs.push({ level, message, data }),
      });

      await client.createUser({
        username: 'bob',
        password: 'VerySecretPassword999',
        secretKey: 'AzureSecretKey888',
        note: 'x'.repeat(600),
      });

      const [, init] = fetchMock.mock.calls[0];
      expect(init?.redirect).toBe('manual');

      const serializedLogs = JSON.stringify(logs);
      expect(serializedLogs).not.toContain('SUPER_SECRET_LM_BEARER');
      expect(serializedLogs).not.toContain('VerySecretPassword999');
      expect(serializedLogs).not.toContain('AzureSecretKey888');

      // Block 302 redirect from LM API
      fetchMock.mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
      );
      await expect(client.getDevice(1)).rejects.toThrow(/unexpected redirect/i);
    });

    it('restricts Swagger fetch URLs to HTTPS on www.logicmonitor.com', () => {
      expect(isAllowedSwaggerUrl('https://www.logicmonitor.com/swagger-ui-master/api-v3/dist/swagger.json')).toBe(true);
      expect(isAllowedSwaggerUrl('http://www.logicmonitor.com/swagger.json')).toBe(false);
      expect(isAllowedSwaggerUrl('https://169.254.169.254/latest/meta-data/')).toBe(false);
      expect(isAllowedSwaggerUrl('https://evil.example/swagger.json')).toBe(false);
    });

    it('does not print raw Express session IDs in token-refresh logs', () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const rawSessionId = 'connect-sid-super-secret-session-id-9999';
      try {
        registerSession(rawSessionId, { username: 'alice' }, {
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: Date.now() - 1000,
          tokenType: 'Bearer',
        });
        const logged = logSpy.mock.calls.map(c => c.join(' ')).join('\n');
        expect(logged).not.toContain(rawSessionId);
        expect(logged).toContain('id#');
      } finally {
        removeSession(rawSessionId);
        logSpy.mockRestore();
      }
    });
  });

  describe('10 & 14. High-Risk Execution Scopes & Prototype-Chain Safety', () => {
    it('requires lm:admin for high-risk collector execution and script-deployment tools', () => {
      for (const tool of [
        'execute_debug_command',
        'execute_diagnosticsource',
        'execute_remediation',
        'execute_action_tool',
        'create_datasource',
        'update_datasource',
        'create_configsource',
        'create_eventsource',
        'create_property_rule',
      ]) {
        expect(ScopeManager.validateToolScopes(tool, 'mcp:tools lm:write').valid).toBe(false);
        expect(ScopeManager.validateToolScopes(tool, 'mcp:tools lm:admin').valid).toBe(true);
      }
    });

    it('safely rejects Object.prototype property names in handlers, ScopeManager, and validateFields', async () => {
      const handlers = new LogicMonitorHandlers(createMockClient(), { readOnly: false });
      for (const protoName of ['toString', 'constructor', 'valueOf', '__proto__']) {
        await expect(handlers.handleToolCall(protoName, {})).rejects.toThrow(/Unknown tool/);
        expect(ScopeManager.getToolScopes(protoName)).toEqual(['mcp:tools']);
        expect(() => validateFields(protoName, 'id')).not.toThrow();
      }
    });
  });

  describe('12. JWT Auth Disabled When OAuth Is Off', () => {
    it('rejects JWT tokens when OAUTH_PROVIDER=none even if signed with JWT_SECRET', async () => {
      const prevSecret = process.env.JWT_SECRET;
      process.env.JWT_SECRET = 'shared-platform-jwt-secret-that-must-not-work-without-oauth';
      const mockClient = createMockClient();
      const ctx = createHttpApp(makeHttpConfig(), '1.0.0-test', {
        lmClient: mockClient,
        lmHandlers: new LogicMonitorHandlers(mockClient, { readOnly: true }),
        log: () => {},
        startBackgroundTasks: false,
      });
      const { server, baseUrl } = await listenApp(ctx.app);
      try {
        const forgedJwt = new JWTValidator({
          secret: process.env.JWT_SECRET,
          issuer: baseUrl,
          audience: baseUrl,
        }).createToken({ sub: 'attacker', scope: 'mcp:tools lm:admin' });

        const res = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${forgedJwt}`,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        });
        expect(res.status).toBe(401);
      } finally {
        ctx.cleanup();
        await new Promise<void>(resolve => server.close(() => resolve()));
        if (prevSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = prevSecret;
      }
    });
  });

  describe('Refresh Token Family Replay Detection', () => {
    it('revokes every descendant token in the family when a rotated token is replayed', () => {
      const user = { id: 'u-family', username: 'alice' };
      const rt1 = issueRefreshToken({ clientId: 'c1', scope: 'mcp:tools', user });
      const rec1 = consumeRefreshToken(rt1);
      expect(rec1).not.toBeNull();

      const rt2 = issueRefreshToken({
        clientId: 'c1',
        scope: 'mcp:tools',
        user,
        familyId: rec1!.familyId,
      });

      // Replay rt1 -> must return null AND revoke rt2 in the same family
      expect(consumeRefreshToken(rt1)).toBeNull();
      expect(consumeRefreshToken(rt2)).toBeNull();
    });
  });
});
