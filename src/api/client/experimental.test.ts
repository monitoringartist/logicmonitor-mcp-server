/**
 * Unit tests for experimental API v4 portal session authentication and
 * `searchLogs` (`POST /santaba/rest/log/search`).
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { LogicMonitorClient } from './index.js';
import { DEFAULT_USER_AGENT } from './base-client.js';
import { MCPError, ErrorCodes } from '../../utils/core/error-handler.js';
import { LogicMonitorApiError } from '../../utils/core/lm-error.js';
import { rateLimiter } from '../../utils/core/rate-limiter.js';

const originalFetch = global.fetch;

function makeResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string | string[]> } = {},
): Response {
  const { status = 200, headers = {} } = init;
  const h = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) {
      for (const item of v) {
        h.append(k, item);
      }
    } else {
      h.set(k, v);
    }
  }
  if (!h.has('content-type')) {
    h.set('content-type', 'application/json');
  }
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: h,
  });
}

let fetchMock: jest.MockedFunction<typeof fetch>;

beforeEach(() => {
  fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;
  global.fetch = fetchMock;
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe('ExperimentalClient.searchLogs (API v4)', () => {
  describe('Authentication', () => {
    it('fails with a clear MCPError when neither JSESSIONID nor username/password are configured', async () => {
      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
      });

      await expect(client.searchLogs({ query: '_partition=default *' })).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.AUTHENTICATION_FAILED,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('authenticates via LM_JSESSIONID, fetches dynamic X-CSRF-Token on v3, and omits Authorization on v4', async () => {
      fetchMock
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-12345' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({
            data: { byId: { logs: {} }, allIds: [] },
            meta: { progress: 1, totalCount: 0, queryId: 'q-1' },
          }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'JSESSIONID=ACTIVE-SESSION-ID',
      });

      const res = await client.searchLogs({
        query: '_partition=default *',
        startAtMS: 1700000000000,
        endAtMS: 1700000300000,
        perPageCount: 10,
      });

      expect(res.meta.queryId).toBe('q-1');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Call 1: GET /functions/dummy with X-Version: 3 & X-CSRF-Token: Fetch
      const [dummyUrl, dummyInit] = fetchMock.mock.calls[0];
      expect(dummyUrl).toBe('https://acme.logicmonitor.com/santaba/rest/functions/dummy');
      const dummyHeaders = dummyInit?.headers as Record<string, string>;
      expect(dummyHeaders['X-Version']).toBe('3');
      expect(dummyHeaders['X-CSRF-Token']).toBe('Fetch');
      expect(dummyHeaders['Cookie']).toBe('JSESSIONID=ACTIVE-SESSION-ID');
      expect(dummyHeaders['Authorization']).toBeUndefined();

      // Call 2: POST /log/search with X-Version: 4, NO Authorization header
      const [searchUrl, searchInit] = fetchMock.mock.calls[1];
      expect(searchUrl).toBe('https://acme.logicmonitor.com/santaba/rest/log/search');
      expect(searchInit?.method).toBe('POST');
      const searchHeaders = searchInit?.headers as Record<string, string>;
      expect(searchHeaders['X-Version']).toBe('4');
      expect(searchHeaders['X-CSRF-Token']).toBe('CSRF-12345');
      expect(searchHeaders['Cookie']).toBe('JSESSIONID=ACTIVE-SESSION-ID');
      expect(searchHeaders['User-Agent']).toBe(DEFAULT_USER_AGENT);
      expect(searchHeaders['Origin']).toBe('https://acme.logicmonitor.com');
      expect(searchHeaders['Authorization']).toBeUndefined();

      const body = JSON.parse(searchInit?.body as string);
      expect(body).toEqual({
        meta: {
          isAsync: false,
          perPageCount: 10,
          queryId: null,
          queryType: 'raw',
          filter: {
            query: '_partition=default *',
            range: { startAtMS: 1700000000000, endAtMS: 1700000300000 },
          },
          allowSearchUpToPartitionLimit: false,
        },
      });
    });

    it('detects expired LM_JSESSIONID when /functions/dummy rotates JSESSIONID', async () => {
      fetchMock.mockResolvedValueOnce(
        makeResponse({}, {
          headers: {
            'x-csrf-token': 'NEW-UNAUTH-CSRF',
            'set-cookie': 'JSESSIONID=NEW-UNAUTH-SESSION; Path=/santaba; HttpOnly; Secure',
          },
        }),
      );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'EXPIRED-SESSION',
      });

      await expect(client.searchLogs({ query: '*' })).rejects.toThrow(/expired/i);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('authenticates via local LM_USERNAME + LM_PASSWORD using 3-step form sign-in with session rotation', async () => {
      fetchMock
        // Step 1: Pre-login dummy -> pre JSESSIONID + pre CSRF
        .mockResolvedValueOnce(
          makeResponse({}, {
            headers: {
              'x-csrf-token': 'PRE-CSRF',
              'set-cookie': [
                'JSESSIONID=ROOT-SESSION; Path=/; HttpOnly',
                'JSESSIONID=PRE-SANTABA-SESSION; Path=/santaba; HttpOnly; Secure',
              ],
            },
          }),
        )
        // Step 2: Sign-in -> rotated JSESSIONID
        .mockResolvedValueOnce(
          makeResponse({ id: 1, username: 'logbot' }, {
            headers: {
              'set-cookie': 'JSESSIONID=AUTH-ROTATED-SESSION; Path=/santaba; HttpOnly; Secure',
            },
          }),
        )
        // Step 3: Post-login dummy -> post CSRF bound to rotated JSESSIONID
        .mockResolvedValueOnce(
          makeResponse({}, {
            headers: { 'x-csrf-token': 'POST-CSRF' },
          }),
        )
        // Step 4: API v4 log search
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-local' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        username: 'logbot',
        password: 'super-secret-password',
      });

      const res = await client.searchLogs({
        query: '_partition=default error',
        startAtMS: 1700000000000,
        endAtMS: 1700000600000,
      });

      expect(res.meta.queryId).toBe('q-local');
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Verify Step 2 sign-in request
      const [signInUrl, signInInit] = fetchMock.mock.calls[1];
      expect(signInUrl).toBe('https://acme.logicmonitor.com/santaba/rest/setting/admins/services/signin');
      expect(signInInit?.method).toBe('POST');
      const signInHeaders = signInInit?.headers as Record<string, string>;
      expect(signInHeaders['Content-Type']).toBe('application/json');
      expect(signInHeaders['X-CSRF-Token']).toBe('PRE-CSRF');
      expect(signInHeaders['Cookie']).toBe('JSESSIONID=PRE-SANTABA-SESSION');
      expect(signInHeaders['Authorization']).toBeUndefined();
      expect(JSON.parse(signInInit?.body as string)).toEqual({
        keepMeSignedIn: false,
        username: 'logbot',
        password: 'super-secret-password',
      });

      // Verify Step 3 post-login CSRF uses rotated JSESSIONID
      const [, postDummyInit] = fetchMock.mock.calls[2];
      expect((postDummyInit?.headers as Record<string, string>)['Cookie']).toBe('JSESSIONID=AUTH-ROTATED-SESSION');

      // Verify Step 4 log search uses rotated JSESSIONID + post CSRF
      const [, searchInit] = fetchMock.mock.calls[3];
      const searchHeaders = searchInit?.headers as Record<string, string>;
      expect(searchHeaders['Cookie']).toBe('JSESSIONID=AUTH-ROTATED-SESSION');
      expect(searchHeaders['X-CSRF-Token']).toBe('POST-CSRF');
      expect(searchHeaders['X-Version']).toBe('4');
      expect(searchHeaders['Authorization']).toBeUndefined();
    });

    it('falls back to legacy /santaba/rpc/signIn on 404 and rejects HTTP 200 with status 403 body', async () => {
      fetchMock
        .mockResolvedValueOnce(
          makeResponse({}, {
            headers: {
              'x-csrf-token': 'PRE-CSRF',
              'set-cookie': 'JSESSIONID=PRE-SESSION; Path=/santaba',
            },
          }),
        )
        .mockResolvedValueOnce(makeResponse({ errorMessage: 'Not Found' }, { status: 404 }))
        .mockResolvedValueOnce(
          makeResponse({ status: 403, errmsg: 'Authentication failed' }, { status: 200 }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        username: 'logbot',
        password: 'wrong-password',
      });

      await expect(client.searchLogs({ query: '*' })).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.AUTHENTICATION_FAILED,
      });

      const [legacyUrl, legacyInit] = fetchMock.mock.calls[2];
      expect(legacyUrl).toBe('https://acme.logicmonitor.com/santaba/rpc/signIn');
      expect(legacyInit?.body).toBe('keepMeSignedIn=false&c=acme&u=logbot&p=wrong-password');
    });

    it('returns an actionable SSO-enforced error message when portal rejects password login due to SSO', async () => {
      fetchMock
        .mockResolvedValueOnce(
          makeResponse({}, {
            headers: {
              'x-csrf-token': 'PRE-CSRF',
              'set-cookie': 'JSESSIONID=PRE-SESSION; Path=/santaba',
            },
          }),
        )
        .mockResolvedValueOnce(
          makeResponse(
            {
              errorMessage: 'Restrict Single Sign-on(SSO) only.',
              errorCode: 1401,
              errorDetail: null,
            },
            { status: 401 },
          ),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        username: 'svc_mcp',
        password: 'secret-password',
      });

      let caught: unknown;
      try {
        await client.searchLogs({ query: '*' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.AUTHENTICATION_FAILED,
        details: {
          status: 401,
          errorCode: 1401,
          step: 'portal-signin',
          reason: 'sso_enforced',
          company: 'acme',
          username: 'svc_mcp',
        },
      });
      const mcpErr = caught as MCPError;
      expect(mcpErr.message).toContain('Single Sign-On (SSO) is enforced');
      expect(mcpErr.message).toContain('svc_mcp');
      expect(mcpErr.message).toContain('acme.logicmonitor.com');
      expect(mcpErr.suggestions?.join(' ')).toContain('LM_JSESSIONID');
      expect(mcpErr.suggestions?.join(' ')).toContain('Restrict Single Sign-On (SSO)');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('re-authenticates automatically and retries once on HTTP 401 when local credentials are configured', async () => {
      fetchMock
        // Initial login (3 calls)
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'PRE1', 'set-cookie': 'JSESSIONID=P1; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'set-cookie': 'JSESSIONID=A1; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF1' } }))
        // First log search -> 401 (portal restarted)
        .mockResolvedValueOnce(
          makeResponse({ errorMessage: 'HTTP 401 Unauthorized', errorCode: 1400 }, { status: 401 }),
        )
        // Re-login (3 calls)
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'PRE2', 'set-cookie': 'JSESSIONID=P2; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'set-cookie': 'JSESSIONID=A2; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF2' } }))
        // Retry log search -> 200
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-retried' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        username: 'logbot',
        password: 'secret',
      });

      const res = await client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 });
      expect(res.meta.queryId).toBe('q-retried');
      expect(fetchMock).toHaveBeenCalledTimes(8);
    });

    it('falls back to local sign-in if configured LM_JSESSIONID is expired and local credentials are also set', async () => {
      fetchMock
        // Configured JSESSIONID rotated (expired)
        .mockResolvedValueOnce(
          makeResponse({}, {
            headers: {
              'x-csrf-token': 'UNAUTH-CSRF',
              'set-cookie': 'JSESSIONID=ROTATED-UNAUTH; Path=/santaba',
            },
          }),
        )
        // Local sign-in fallback (3 calls)
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'PRE', 'set-cookie': 'JSESSIONID=PRE-S; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'set-cookie': 'JSESSIONID=FALLBACK-AUTH; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'FALLBACK-CSRF' } }))
        // Log search
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-fallback' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'EXPIRED-COOKIE',
        username: 'logbot',
        password: 'secret',
      });

      const res = await client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 });
      expect(res.meta.queryId).toBe('q-fallback');
    });
  });

  describe('Query Modes, Async Polling, Pagination & Validation', () => {
    function makeAuthenticatedClient(): LogicMonitorClient {
      fetchMock.mockResolvedValueOnce(
        makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }),
      );
      return new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'SESSION-OK',
      });
    }

    it('supports aggregate queries with optional fields and allowSearchUpToPartitionLimit', async () => {
      const client = makeAuthenticatedClient();
      fetchMock.mockResolvedValueOnce(
        makeResponse({
          data: { byId: { aggregate: { '1': { _sum: 100, GB: 0.1 } } }, allIds: [{ model: 'aggregate', id: '1' }] },
          meta: { progress: 1, totalCount: 42, queryId: 'q-agg' },
        }),
      );

      const res = await client.searchLogs({
        query: '_partition=default * | bucket(span=1m) | sum(_size) by _bucket',
        queryType: 'aggregate',
        perPageCount: 300,
        startAtMS: 1700000000, // epoch seconds -> defensively converted to ms
        endAtMS: 1700000600,
        fields: ['_bucket', '_sum'],
        allowSearchUpToPartitionLimit: true,
      });

      expect(res.meta.queryId).toBe('q-agg');
      const body = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);
      expect(body.meta).toEqual({
        isAsync: false,
        perPageCount: 300,
        queryId: null,
        queryType: 'aggregate',
        filter: {
          query: '_partition=default * | bucket(span=1m) | sum(_size) by _bucket',
          range: {
            startAtMS: 1700000000000,
            endAtMS: 1700000600000,
          },
        },
        allowSearchUpToPartitionLimit: true,
        fields: ['_bucket', '_sum'],
      });
    });

    it('polls async queries until progress reaches 1 and reports MCP progress notifications', async () => {
      const client = makeAuthenticatedClient();
      fetchMock
        // Initial async submit -> progress 0
        .mockResolvedValueOnce(
          makeResponse({
            data: { byId: {}, allIds: [] },
            meta: { progress: 0, queryId: 'q-async-1' },
          }),
        )
        // Poll 1 -> progress 0.5
        .mockResolvedValueOnce(
          makeResponse({
            data: { byId: {}, allIds: [] },
            meta: { progress: 0.5, queryId: 'q-async-1' },
          }),
        )
        // Poll 2 -> progress 1 (complete)
        .mockResolvedValueOnce(
          makeResponse({
            data: { byId: { aggregate: { '1': { count: 10 } } }, allIds: [{ model: 'aggregate', id: '1' }] },
            meta: { progress: 1, queryId: 'q-async-1', totalCount: 10 },
          }),
        );

      const progressUpdates: Array<[number, number]> = [];
      const res = await client.searchLogs(
        {
          query: '_partition=default * | count',
          queryType: 'aggregate',
          perPageCount: 300,
          isAsync: true,
          pollIntervalMs: 50,
          startAtMS: 1700000000000,
          endAtMS: 1700003600000,
        },
        async (progress, total) => {
          progressUpdates.push([progress, total]);
        },
      );

      expect(res.meta.progress).toBe(1);
      expect(res.meta.totalCount).toBe(10);
      expect(progressUpdates).toEqual([[0, 100], [50, 100], [100, 100]]);

      // Verify poll payload posts back to /log/search with meta.queryId
      const pollBody = JSON.parse(fetchMock.mock.calls[2][1]?.body as string);
      expect(pollBody).toEqual({
        meta: {
          isAsync: true,
          perPageCount: 300,
          queryType: 'aggregate',
          queryId: 'q-async-1',
        },
      });
    });

    it('returns immediately when isAsync is true and waitForCompletion is false', async () => {
      const client = makeAuthenticatedClient();
      fetchMock.mockResolvedValueOnce(
        makeResponse({
          data: { byId: {}, allIds: [] },
          meta: { progress: 0, queryId: 'q-no-wait' },
        }),
      );

      const res = await client.searchLogs({
        query: '_partition=default *',
        isAsync: true,
        waitForCompletion: false,
        startAtMS: 1700000000000,
        endAtMS: 1700003600000,
      });

      expect(res.meta.queryId).toBe('q-no-wait');
      expect(res.meta.progress).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(2); // 1 dummy + 1 initial search
    });

    it('supports cursor pagination for raw log queries', async () => {
      const client = makeAuthenticatedClient();
      fetchMock.mockResolvedValueOnce(
        makeResponse({
          data: { byId: { logs: { 'log-2': { message: 'page 2' } } }, allIds: [{ model: 'logs', id: 'log-2' }] },
          meta: { progress: 1, isLastPage: true, queryId: 'q-raw-1' },
        }),
      );

      const res = await client.searchLogs({
        queryType: 'raw',
        queryId: 'q-raw-1',
        cursor: 'next-page-cursor-token',
        query: '_partition=default *',
        startAtMS: 1700000000000,
        endAtMS: 1700003600000,
        perPageCount: 100,
      });

      expect(res.meta.isLastPage).toBe(true);
      const body = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);
      expect(body.meta).toEqual({
        isAsync: false,
        perPageCount: 100,
        queryType: 'raw',
        queryId: 'q-raw-1',
        cursor: 'next-page-cursor-token',
        filter: {
          query: '_partition=default *',
          range: { startAtMS: 1700000000000, endAtMS: 1700003600000 },
        },
      });
    });

    it('rejects invalid queryType, perPageCount, and inverted time ranges', async () => {
      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'SESSION-OK',
      });

      await expect(
        client.searchLogs({ queryType: 'invalid' as any }),
      ).rejects.toBeInstanceOf(MCPError);

      await expect(
        client.searchLogs({ perPageCount: 0 }),
      ).rejects.toBeInstanceOf(MCPError);

      await expect(
        client.searchLogs({ startAtMS: 1700003600000, endAtMS: 1700000000000 }),
      ).rejects.toBeInstanceOf(MCPError);
    });
  });

  describe('JSESSIONID idle keepalive', () => {
    it('fetches CSRF and pings GET /device/devices?size=1 without Authorization header when idle', async () => {
      fetchMock
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'KEEPALIVE-CSRF' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({ total: 1, items: [{ id: 1 }] }, { status: 200 }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      const result = await client.keepaliveJsessionId();

      expect(result).toEqual({ status: 'ok', httpStatus: 200 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const [pingUrl, pingInit] = fetchMock.mock.calls[1];
      expect(pingUrl).toBe('https://acme.logicmonitor.com/santaba/rest/device/devices?size=1');
      expect(pingInit?.method).toBe('GET');
      const headers = pingInit?.headers as Record<string, string>;
      expect(headers['X-Version']).toBe('3');
      expect(headers['X-CSRF-Token']).toBe('KEEPALIVE-CSRF');
      expect(headers['Cookie']).toBe('JSESSIONID=ACTIVE-SESSION');
      expect(headers['Authorization']).toBeUndefined();
    });

    it('skips keepalive ping when JSESSIONID was already used within the idle threshold', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-1' } }))
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-1' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Immediately after searchLogs, keepalive should be skipped without network calls
      const result = await client.keepaliveJsessionId({ idleThresholdMs: 15 * 60 * 1000 });
      expect(result).toEqual({ status: 'skipped', reason: 'recently_used' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reports expired when /functions/dummy rotates JSESSIONID', async () => {
      fetchMock.mockResolvedValueOnce(
        makeResponse({}, {
          headers: {
            'x-csrf-token': 'UNAUTH-CSRF',
            'set-cookie': 'JSESSIONID=NEW-UNAUTH; Path=/santaba',
          },
        }),
      );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'DEAD-SESSION',
      });

      const result = await client.keepaliveJsessionId();
      expect(result).toEqual({ status: 'expired', httpStatus: 200, reason: 'session_rotated' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('reports expired when /device/devices?size=1 returns HTTP 401', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-1' } }))
        .mockResolvedValueOnce(makeResponse({ errorMessage: 'Unauthorized' }, { status: 401 }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'EXPIRED-SESSION',
      });

      const result = await client.keepaliveJsessionId();
      expect(result).toEqual({ status: 'expired', httpStatus: 401, reason: 'unauthorized' });
    });

    it('starts/stops timer cleanly and does not start when disabled or without JSESSIONID', () => {
      const noSessionClient = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
      });
      expect(noSessionClient.startJsessionIdKeepalive(15)).toBe(false);

      const sessionClient = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });
      expect(sessionClient.startJsessionIdKeepalive(0)).toBe(false);
      expect(sessionClient.startJsessionIdKeepalive(15)).toBe(true);
      sessionClient.stopJsessionIdKeepalive();
    });

    it('fires background keepalive when idle and stops automatically after expiry', async () => {
      jest.useFakeTimers();
      try {
        fetchMock
          // Tick 1: alive
          .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-1' } }))
          .mockResolvedValueOnce(makeResponse({ total: 1, items: [] }, { status: 200 }))
          // Tick 2: expired (session rotated)
          .mockResolvedValueOnce(
            makeResponse({}, {
              headers: {
                'x-csrf-token': 'CSRF-NEW',
                'set-cookie': 'JSESSIONID=ROTATED; Path=/santaba',
              },
            }),
          );

        const client = new LogicMonitorClient({
          company: 'acme',
          bearerToken: 'api-bearer-token',
          jsessionId: 'ACTIVE-SESSION',
        });

        expect(client.startJsessionIdKeepalive(15)).toBe(true);

        // Advance 15 minutes -> Tick 1 runs (2 fetch calls)
        await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
        expect(fetchMock).toHaveBeenCalledTimes(2);

        // Advance another 15 minutes -> Tick 2 runs (1 fetch call -> expired -> stops timer)
        await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
        expect(fetchMock).toHaveBeenCalledTimes(3);

        // Advance another 30 minutes -> no further calls because timer stopped on expiry
        await jest.advanceTimersByTimeAsync(30 * 60 * 1000);
        expect(fetchMock).toHaveBeenCalledTimes(3);

        client.stopJsessionIdKeepalive();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('translateLogQuery (POST /log/query/english)', () => {
    it('translates an English log query into LQL using API v4 session headers without Authorization', async () => {
      fetchMock
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-ENG' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({
            notification: {},
            query: '_message ~ "error" | count by _resource.name | sort by _count desc | limit 10',
          }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      const res = await client.translateLogQuery({
        query: '  Show top 10 hosts with error logs grouped by host  ',
      });

      expect(res).toEqual({
        notification: {},
        query: '_message ~ "error" | count by _resource.name | sort by _count desc | limit 10',
      });

      const [url, init] = fetchMock.mock.calls[1];
      expect(url).toBe('https://acme.logicmonitor.com/santaba/rest/log/query/english');
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers['X-Version']).toBe('4');
      expect(headers['X-CSRF-Token']).toBe('CSRF-ENG');
      expect(headers['Cookie']).toBe('JSESSIONID=ACTIVE-SESSION');
      expect(headers['Authorization']).toBeUndefined();
      expect(JSON.parse(init?.body as string)).toEqual({
        query: 'Show top 10 hosts with error logs grouped by host',
      });
    });

    it('preserves success-with-warning notification metadata from Log Copilot', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-ENG' } }))
        .mockResolvedValueOnce(
          makeResponse({
            notification: {
              type: 'success-with-warning',
              message: 'Log Copilot ignores time ranges in queries.',
              url: 'https://www.logicmonitor.com/support/logpilot-natural-language-querying',
            },
            query: '* | count(_size)',
          }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      const res = await client.translateLogQuery({
        query: 'How to count number of log in last 5 minute',
      });

      expect(res.query).toBe('* | count(_size)');
      expect(res.notification?.type).toBe('success-with-warning');
    });

    it('rejects empty or whitespace-only queries before calling the API', async () => {
      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(client.translateLogQuery({ query: '   ' })).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.MISSING_REQUIRED_FIELD,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('Resilience: API v4 errors, retries, timeouts & future response changes', () => {
    it('retries once on HTTP 401 with X-CSRF-Token: Required for configured LM_JSESSIONID', async () => {
      fetchMock
        // Initial CSRF fetch
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'STALE-CSRF' } }))
        // API v4 rejects stale CSRF
        .mockResolvedValueOnce(
          makeResponse('<html>401 CSRF Required</html>', {
            status: 401,
            headers: { 'content-type': 'text/html', 'x-csrf-token': 'Required' },
          }),
        )
        // Fresh CSRF fetch succeeds (same JSESSIONID, not rotated)
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'FRESH-CSRF' } }))
        // Retry succeeds
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-csrf-ok' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      const res = await client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 });
      expect(res.meta.queryId).toBe('q-csrf-ok');
      expect(fetchMock).toHaveBeenCalledTimes(4);
      const retryHeaders = fetchMock.mock.calls[3][1]?.headers as Record<string, string>;
      expect(retryHeaders['X-CSRF-Token']).toBe('FRESH-CSRF');
    });

    it('backs off and retries on HTTP 429 rate limits on API v4', async () => {
      jest.spyOn(rateLimiter, 'sleep').mockResolvedValue(undefined);
      jest.spyOn(rateLimiter, 'getRetryDelay').mockReturnValue(1);

      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(
          makeResponse({ errorMessage: 'Rate limit exceeded', errorCode: 1429 }, { status: 429 }),
        )
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-429-ok' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
        maxRetries: 2,
      });

      const res = await client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 });
      expect(res.meta.queryId).toBe('q-429-ok');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('throws LogicMonitorApiError when HTTP 429 retries are exhausted', async () => {
      jest.spyOn(rateLimiter, 'sleep').mockResolvedValue(undefined);
      jest.spyOn(rateLimiter, 'getRetryDelay').mockReturnValue(1);

      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ errorMessage: 'Too Many Requests', errorCode: 1429 }, { status: 429 }))
        .mockResolvedValueOnce(makeResponse({ errorMessage: 'Too Many Requests', errorCode: 1429 }, { status: 429 }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
        maxRetries: 1,
      });

      await expect(
        client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
      ).rejects.toBeInstanceOf(LogicMonitorApiError);
    });

    it('deduplicates concurrent portal logins when parallel API v4 calls fire together', async () => {
      fetchMock
        // Single 3-step login
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'x-csrf-token': 'PRE', 'set-cookie': 'JSESSIONID=P1; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({}, { headers: { 'set-cookie': 'JSESSIONID=A1; Path=/santaba' } }),
        )
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'POST' } }))
        // Two parallel v4 searches
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-1' } }),
        )
        .mockResolvedValueOnce(
          makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1, queryId: 'q-2' } }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        username: 'logbot',
        password: 'secret',
      });

      const [r1, r2] = await Promise.all([
        client.searchLogs({ query: 'a', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
        client.searchLogs({ query: 'b', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
      ]);

      expect([r1.meta.queryId, r2.meta.queryId].sort()).toEqual(['q-1', 'q-2']);
      // 3 login requests + 2 searches = 5 total (not 6 + 2 = 8)
      expect(fetchMock).toHaveBeenCalledTimes(5);
    });

    it('preserves object errorDetail on HTTP 400/406/415/500 responses from API v4', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(
          makeResponse(
            {
              errorCode: 1500,
              errorMessage: 'Failed to generate query',
              errorDetail: {
                type: 'error',
                message: 'Please refer to the documentation',
                url: 'https://www.logicmonitor.com/support/logpilot-natural-language-querying',
              },
            },
            { status: 500 },
          ),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      try {
        await client.translateLogQuery({ query: 'What is the weather in Tokyo?' });
        throw new Error('Expected error');
      } catch (err) {
        expect(err).toBeInstanceOf(LogicMonitorApiError);
        const lmErr = err as LogicMonitorApiError;
        expect(lmErr.status).toBe(500);
        expect(lmErr.errorMessage).toBe('Failed to generate query');
        expect(lmErr.toMCPError()).toContain('Please refer to the documentation');
        expect(lmErr.toMCPError()).not.toContain('[object Object]');
      }
    });

    it('converts AbortError timeouts into a descriptive timeout error on API v4', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockImplementationOnce(async () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        });

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
        timeout: 1000,
      });

      await expect(
        client.translateLogQuery({ query: 'Show error logs' }),
      ).rejects.toThrow(/Request timeout after 1000ms: POST \/log\/query\/english/);
    });

    it('supports manual queryId-only polling and returns partial result when maxPollAttempts is reached', async () => {
      jest.spyOn(rateLimiter, 'sleep').mockResolvedValue(undefined);

      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 0.25, queryId: 'q-slow' } }))
        .mockResolvedValueOnce(makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 0.5, queryId: 'q-slow' } }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      const res = await client.searchLogs({
        queryId: 'q-slow',
        queryType: 'aggregate',
        perPageCount: 100,
        maxPollAttempts: 1,
        pollIntervalMs: 50,
      });

      expect(res.meta.progress).toBe(0.5);
      expect(res.meta.queryId).toBe('q-slow');
      const initialBody = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);
      expect(initialBody).toEqual({
        meta: {
          isAsync: true,
          perPageCount: 100,
          queryType: 'aggregate',
          queryId: 'q-slow',
        },
      });
    });

    it('rejects HTTP 200 HTML/non-JSON responses (e.g. SSO redirect or changed endpoint) as API_REQUEST_FAILED', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(
          makeResponse('<!DOCTYPE html><html><body>SSO Login</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(
        client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({
          experimental: true,
          path: '/log/search',
        }),
      });
    });

    it('rejects HTTP 200 responses containing an API error envelope', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(
          makeResponse({ errorCode: 1500, errorMessage: 'Internal query failure' }, { status: 200 }),
        );

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(
        client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
      ).rejects.toBeInstanceOf(LogicMonitorApiError);
    });

    it('detects unexpected changed JSON schema from /log/search on HTTP 200', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ v5Results: [], cursorToken: 'abc' }, { status: 200 }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(
        client.searchLogs({ query: '*', startAtMS: 1700000000000, endAtMS: 1700000300000 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({
          experimental: true,
          receivedKeys: ['v5Results', 'cursorToken'],
        }),
      });
    });

    it('detects async /log/search response with progress < 1 and missing meta.queryId', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ data: {}, meta: { progress: 0 } }, { status: 200 }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(
        client.searchLogs({
          query: '*',
          isAsync: true,
          startAtMS: 1700000000000,
          endAtMS: 1700000300000,
        }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({ experimental: true }),
      });
    });

    it('detects unexpected changed JSON schema from /log/query/english missing string query', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ notification: {}, lqlExpression: '* | count' }, { status: 200 }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      await expect(
        client.translateLogQuery({ query: 'Count all logs' }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.API_REQUEST_FAILED,
        details: expect.objectContaining({
          experimental: true,
          path: '/log/query/english',
          receivedKeys: ['notification', 'lqlExpression'],
        }),
      });
    });

    it('omits filter when paginating by queryId + cursor alone and rejects non-finite timestamps', async () => {
      fetchMock
        .mockResolvedValueOnce(makeResponse({}, { headers: { 'x-csrf-token': 'CSRF-OK' } }))
        .mockResolvedValueOnce(makeResponse({ data: { byId: {}, allIds: [] }, meta: { progress: 1 } }));

      const client = new LogicMonitorClient({
        company: 'acme',
        bearerToken: 'api-bearer-token',
        jsessionId: 'ACTIVE-SESSION',
      });

      // Cursor pagination without filter inputs hits buildFilter(false) -> undefined
      await client.searchLogs({ queryId: 'existing-q-1', cursor: 'cursor-1' });
      expect(fetchMock.mock.calls[1][0]).toContain('/log/search');
      const pollBody = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);
      expect(pollBody.meta.queryId).toBe('existing-q-1');
      expect(pollBody.meta.cursor).toBe('cursor-1');
      expect(pollBody.meta.filter).toBeUndefined();

      // Non-finite startAtMS passes through toEpochMillis and triggers invalid time range error
      await expect(
        client.searchLogs({ query: '*', startAtMS: Number.NaN, endAtMS: 1700003600000 }),
      ).rejects.toMatchObject({
        name: 'MCPError',
        code: ErrorCodes.INVALID_PARAMETERS,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
