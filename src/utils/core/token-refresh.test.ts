/**
 * Tests for OAuth Token Refresh Manager (`src/utils/core/token-refresh.ts`).
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import {
  registerSession,
  getSession,
  updateSessionTokens,
  removeSession,
  registerRefreshCallback,
  needsRefresh,
  getValidToken,
  getActiveSessions,
  cleanupExpiredSessions,
  startPeriodicCleanup,
  TokenData,
} from './token-refresh.js';

describe('token-refresh manager', () => {
  const createdSessions: string[] = [];
  let logSpy: jest.SpiedFunction<typeof console.log>;
  let errorSpy: jest.SpiedFunction<typeof console.error>;

  const track = (id: string): string => {
    createdSessions.push(id);
    return id;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    while (createdSessions.length > 0) {
      removeSession(createdSessions.pop()!);
    }
    jest.clearAllTimers();
    jest.useRealTimers();
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('registers, retrieves, updates, and removes sessions', () => {
    const id = track('sess-crud');
    const tokens: TokenData = {
      accessToken: 'tok-1',
      refreshToken: 'ref-1',
      expiresAt: Date.now() + 60 * 60 * 1000,
      tokenType: 'Bearer',
      scope: 'mcp:tools',
    };

    registerSession(id, { username: 'alice' }, tokens);
    const fetched = getSession(id);
    expect(fetched).toBeDefined();
    expect(fetched?.tokens.accessToken).toBe('tok-1');
    expect(fetched?.user).toEqual({ username: 'alice' });

    updateSessionTokens(id, { ...tokens, accessToken: 'tok-2' });
    expect(getSession(id)?.tokens.accessToken).toBe('tok-2');

    // Updating a nonexistent session is a no-op
    updateSessionTokens('sess-missing', tokens);
    expect(getSession('sess-missing')).toBeUndefined();

    removeSession(id);
    expect(getSession(id)).toBeUndefined();
  });

  it('reports needsRefresh based on expiry buffer and handles missing sessions', () => {
    expect(needsRefresh('nonexistent')).toBe(false);

    const freshId = track('sess-fresh');
    registerSession(freshId, { username: 'bob' }, {
      accessToken: 'fresh',
      expiresAt: Date.now() + 30 * 60 * 1000,
      tokenType: 'Bearer',
    });
    expect(needsRefresh(freshId, 5)).toBe(false);
    expect(needsRefresh(freshId, 35)).toBe(true);

    const soonId = track('sess-soon');
    registerSession(soonId, { username: 'carol' }, {
      accessToken: 'soon',
      expiresAt: Date.now() + 2 * 60 * 1000,
      tokenType: 'Bearer',
    });
    expect(needsRefresh(soonId)).toBe(true);
  });

  it('returns access token immediately when fresh and refreshes when within buffer', async () => {
    expect(await getValidToken('missing')).toBeNull();

    const freshId = track('sess-valid');
    registerSession(freshId, { username: 'dave' }, {
      accessToken: 'valid-token',
      expiresAt: Date.now() + 20 * 60 * 1000,
      tokenType: 'Bearer',
    });
    expect(await getValidToken(freshId)).toBe('valid-token');

    const expiringId = track('sess-expiring');
    registerSession(expiringId, { username: 'erin' }, {
      accessToken: 'old-token',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + 60 * 1000,
      tokenType: 'Bearer',
    });
    const refreshFn = jest.fn(async (rt: string): Promise<TokenData> => ({
      accessToken: `refreshed-from-${rt}`,
      refreshToken: 'refresh-2',
      expiresAt: Date.now() + 60 * 60 * 1000,
      tokenType: 'Bearer',
    }));
    registerRefreshCallback(expiringId, refreshFn);

    const token = await getValidToken(expiringId);
    expect(token).toBe('refreshed-from-refresh-1');
    expect(refreshFn).toHaveBeenCalledWith('refresh-1');
    expect(getSession(expiringId)?.tokens.refreshToken).toBe('refresh-2');
  });

  it('returns null and removes session when refresh fails or lacks callback/refreshToken', async () => {
    const noRefreshId = track('sess-no-rt');
    registerSession(noRefreshId, { username: 'frank' }, {
      accessToken: 'old',
      expiresAt: Date.now() + 1000,
      tokenType: 'Bearer',
    });
    expect(await getValidToken(noRefreshId)).toBeNull();

    const noCbId = track('sess-no-cb');
    registerSession(noCbId, { username: 'grace' }, {
      accessToken: 'old',
      refreshToken: 'rt',
      expiresAt: Date.now() + 1000,
      tokenType: 'Bearer',
    });
    expect(await getValidToken(noCbId)).toBeNull();

    const failId = track('sess-fail');
    registerSession(failId, { username: 'heidi' }, {
      accessToken: 'old',
      refreshToken: 'rt-fail',
      expiresAt: Date.now() + 1000,
      tokenType: 'Bearer',
    });
    registerRefreshCallback(failId, async () => {
      throw new Error('IdP down');
    });
    expect(await getValidToken(failId)).toBeNull();
    expect(getSession(failId)).toBeUndefined();
  });

  it('triggers scheduled background refresh before expiry and handles already-expired tokens', async () => {
    const expiredId = track('sess-already-expired');
    registerSession(expiredId, { username: 'ivan' }, {
      accessToken: 'expired',
      refreshToken: 'rt-exp',
      expiresAt: Date.now() - 1000,
      tokenType: 'Bearer',
    });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('already expired'));

    const schedId = track('sess-sched');
    const refreshCb = jest.fn(async (): Promise<TokenData> => ({
      accessToken: 'auto-refreshed',
      refreshToken: 'rt-next',
      expiresAt: Date.now() + 60 * 60 * 1000,
      tokenType: 'Bearer',
    }));
    registerRefreshCallback(schedId, refreshCb);
    registerSession(schedId, { username: 'judy' }, {
      accessToken: 'initial',
      refreshToken: 'rt-init',
      expiresAt: Date.now() + 6 * 60 * 1000, // refreshes in 1 min
      tokenType: 'Bearer',
    });

    await jest.advanceTimersByTimeAsync(60 * 1000 + 10);
    expect(refreshCb).toHaveBeenCalledTimes(1);
    expect(getSession(schedId)?.tokens.accessToken).toBe('auto-refreshed');

    // Scheduled timer error path is caught without unhandled rejection
    const failSchedId = track('sess-sched-fail');
    registerRefreshCallback(failSchedId, async () => {
      throw new Error('timer refresh error');
    });
    registerSession(failSchedId, { username: 'mallory' }, {
      accessToken: 'initial',
      refreshToken: 'rt-bad',
      expiresAt: Date.now() + 6 * 60 * 1000,
      tokenType: 'Bearer',
    });
    await jest.advanceTimersByTimeAsync(60 * 1000 + 10);
    expect(errorSpy).toHaveBeenCalled();
    expect(getSession(failSchedId)).toBeUndefined();
  });

  it('lists active sessions, cleans up expired non-refreshable sessions, and runs periodic cleanup', () => {
    const activeId = track('sess-list-active');
    const expiredNoRtId = track('sess-list-expired');
    const expiredWithRtId = track('sess-list-expired-rt');

    registerSession(activeId, { displayName: 'Display User' }, {
      accessToken: 'a',
      expiresAt: Date.now() + 60 * 60 * 1000,
      tokenType: 'Bearer',
    });
    registerSession(expiredNoRtId, {}, {
      accessToken: 'b',
      expiresAt: Date.now() - 5000,
      tokenType: 'Bearer',
    });
    registerSession(expiredWithRtId, { username: 'with-rt' }, {
      accessToken: 'c',
      refreshToken: 'rt',
      expiresAt: Date.now() - 5000,
      tokenType: 'Bearer',
    });

    const active = getActiveSessions();
    expect(active.find(s => s.sessionId === activeId)?.user).toBe('Display User');
    expect(active.find(s => s.sessionId === expiredNoRtId)?.user).toBe('unknown');
    expect(active.find(s => s.sessionId === expiredWithRtId)?.hasRefreshToken).toBe(true);

    expect(cleanupExpiredSessions()).toBe(1);
    expect(getSession(expiredNoRtId)).toBeUndefined();
    expect(getSession(activeId)).toBeDefined();
    expect(getSession(expiredWithRtId)).toBeDefined();

    // Periodic cleanup removes newly expired sessions
    const periodicId = track('sess-periodic');
    registerSession(periodicId, { username: 'periodic' }, {
      accessToken: 'p',
      expiresAt: Date.now() + 500,
      tokenType: 'Bearer',
    });
    const interval = startPeriodicCleanup(1000);
    jest.advanceTimersByTime(1000);
    clearInterval(interval);

    expect(getSession(periodicId)).toBeUndefined();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Cleaned up 1 expired session'));
  });
});
