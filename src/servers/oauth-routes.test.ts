/**
 * Tests for OAuth 2.1 Authorization Server & Passport routes (`src/servers/oauth-routes.ts`).
 */

import { describe, it, expect, jest, beforeAll, afterAll } from '@jest/globals';
import crypto from 'crypto';
import http from 'http';
import express, { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import passport from 'passport';
import { registerOAuthRoutes } from './oauth-routes.js';
import { JWTValidator } from '../utils/core/jwt-validator.js';
import {
  issueAuthorizationCode,
  issueRefreshToken,
  storePendingAuthorization,
} from '../utils/core/oauth-as.js';
import { removeSession } from '../utils/core/token-refresh.js';

function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

describe('registerOAuthRoutes', () => {
  let server: http.Server;
  let baseUrl: string;
  let authSpy: jest.SpiedFunction<typeof passport.authenticate>;
  let logSpy: jest.SpiedFunction<typeof console.log>;
  const logs: Array<{ level: string; message: string }> = [];

  beforeAll(async () => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    // Mock passport.authenticate to either redirect (for /auth/login & /oauth/authorize)
    // or attach an authenticated mock user & session (for /auth/callback)
    authSpy = jest.spyOn(passport, 'authenticate').mockImplementation((() => {
      return (req: Request, res: Response, next: NextFunction) => {
        if (req.path === '/auth/callback') {
          (req as any).user = {
            id: 'user-1',
            username: 'octocat',
            displayName: 'The Octocat',
            email: 'octocat@example.com',
            provider: 'github',
            tokens: {
              accessToken: 'idp-access',
              refreshToken: 'idp-refresh',
              expiresAt: Date.now() + 3600_000,
            },
          };
          (req as any).session = { id: 'oauth-test-session-1' };
          return next();
        }
        return res.redirect('https://idp.example.com/authorize');
      };
    }) as any);

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use(cookieParser());
    app.use((req, _res, next) => {
      (req as any).session = { id: 'oauth-test-session-1' };
      (req as any).logout = (cb: () => void) => cb();
      (req as any).csrfToken = () => 'test-csrf-token';
      next();
    });

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const jwtValidator = new JWTValidator({
      secret: 'test-jwt-secret-key-for-oauth-routes-suite',
      issuer: baseUrl,
      audience: baseUrl,
      expiresIn: 3600,
      algorithm: 'HS256',
    });

    registerOAuthRoutes(app, {
      oauthConfig: {
        provider: 'google',
        clientId: 'idp-client-id',
        clientSecret: 'idp-client-secret',
        callbackUrl: `${baseUrl}/auth/callback`,
        sessionSecret: 'test-session-secret',
        scope: 'openid,email',
        tokenRefreshEnabled: true,
      },
      baseUrl,
      jwtValidator,
      authLimiter: (_req, _res, next) => next(),
      loginLimiter: (_req, _res, next) => next(),
      ensureAuthenticated: (_req, _res, next) => next(),
      log: (level, message) => {
        logs.push({ level, message });
      },
      onLogout: (sessionId) => {
        logs.push({ level: 'info', message: `logout:${sessionId}` });
      },
    });
  });

  afterAll(async () => {
    removeSession('oauth-test-session-1');
    authSpy.mockRestore();
    logSpy.mockRestore();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('serves RFC 9728 and RFC 8414 discovery metadata', async () => {
    const prm = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    expect(prm.status).toBe(200);
    const prmJson = await prm.json() as any;
    expect(prmJson.resource).toBe(baseUrl);
    expect(prmJson.authorization_servers).toEqual([baseUrl]);

    const asm = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    expect(asm.status).toBe(200);
    const asmJson = await asm.json() as any;
    expect(asmJson.issuer).toBe(baseUrl);
    expect(asmJson.authorization_endpoint).toBe(`${baseUrl}/oauth/authorize`);
    expect(asmJson.token_endpoint).toBe(`${baseUrl}/oauth/token`);
    expect(asmJson.registration_endpoint).toBe(`${baseUrl}/oauth/register`);
  });

  it('handles /logout and /csrf-token endpoints', async () => {
    const logoutRes = await fetch(`${baseUrl}/logout`, { redirect: 'manual' });
    expect(logoutRes.status).toBe(302);
    expect(logoutRes.headers.get('location')).toBe('/');

    const csrfRes = await fetch(`${baseUrl}/csrf-token`);
    expect(csrfRes.status).toBe(200);
    expect(await csrfRes.json()).toEqual({ csrfToken: 'test-csrf-token' });
  });

  it('validates and registers clients via POST /oauth/register', async () => {
    // Missing redirect_uris
    let res = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_redirect_uri');

    // Non-string redirect_uri
    res = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [123] }),
    });
    expect(res.status).toBe(400);

    // Malformed redirect_uri
    res = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['not-a-url'] }),
    });
    expect(res.status).toBe(400);

    // Valid registration
    res = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://127.0.0.1:9999/cb'],
        client_name: 'Test MCP Client',
        scope: 'mcp:tools lm:read',
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json() as any;
    expect(body.client_id).toBeTruthy();
    expect(body.client_name).toBe('Test MCP Client');
    expect(body.redirect_uris).toEqual(['http://127.0.0.1:9999/cb']);
  });

  it('validates /oauth/authorize parameters and starts PKCE transaction', async () => {
    // Register a client first
    const regRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:9999/cb'] }),
    });
    const { client_id: clientId } = await regRes.json() as any;

    // Missing client_id
    let res = await fetch(`${baseUrl}/oauth/authorize`, { redirect: 'manual' });
    expect(res.status).toBe(400);

    // Unknown client_id
    res = await fetch(`${baseUrl}/oauth/authorize?client_id=unknown`, { redirect: 'manual' });
    expect(res.status).toBe(400);

    // Unregistered redirect_uri
    res = await fetch(`${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=http://evil.example/cb`, {
      redirect: 'manual',
    });
    expect(res.status).toBe(400);

    // Unsupported response_type -> redirects with error
    res = await fetch(
      `${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&response_type=token&state=s1`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=unsupported_response_type');
    expect(res.headers.get('location')).toContain('state=s1');

    // Missing code_challenge
    res = await fetch(
      `${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&response_type=code`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=invalid_request');

    // Invalid code_challenge_method
    res = await fetch(
      `${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&response_type=code&code_challenge=abc&code_challenge_method=plain`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('code_challenge_method');

    // Invalid resource parameter (different origin)
    res = await fetch(
      `${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&response_type=code&code_challenge=abc&code_challenge_method=S256&resource=${encodeURIComponent('https://other.example.com')}`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=invalid_target');

    // Valid authorize request -> sets mcp_oauth_tx cookie and redirects to IdP
    const verifier = 'valid-pkce-verifier-string-1234567890abcdef';
    const challenge = pkceChallenge(verifier);
    res = await fetch(
      `${baseUrl}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&state=xyz&resource=${encodeURIComponent(baseUrl)}`,
      { redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://idp.example.com/authorize');
    expect(res.headers.get('set-cookie')).toContain('mcp_oauth_tx=');
  });

  it('completes /auth/callback for pending MCP transaction, expired cookie, and direct login', async () => {
    // 1. Direct login (no transaction cookie) -> redirects to /
    let res = await fetch(`${baseUrl}/auth/callback`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

    // 2. Unknown/expired transaction cookie -> clears cookie and redirects to /
    res = await fetch(`${baseUrl}/auth/callback`, {
      headers: { Cookie: 'mcp_oauth_tx=expired-tx-id' },
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/');

    // 3. Valid pending transaction -> issues code and redirects to client redirect_uri
    const verifier = 'callback-pkce-verifier-1234567890abcdef';
    storePendingAuthorization('valid-tx-1', {
      clientId: 'client-cb',
      redirectUri: 'http://127.0.0.1:9999/cb',
      codeChallenge: pkceChallenge(verifier),
      codeChallengeMethod: 'S256',
      scope: 'mcp:tools',
      resources: [baseUrl],
      state: 'st-99',
      createdAt: Date.now(),
    });
    res = await fetch(`${baseUrl}/auth/callback`, {
      headers: { Cookie: 'mcp_oauth_tx=valid-tx-1' },
      redirect: 'manual',
    });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('http://127.0.0.1:9999/cb');
    expect(loc.searchParams.get('state')).toBe('st-99');
    expect(loc.searchParams.get('code')).toBeTruthy();
  });

  it('handles /oauth/token for authorization_code, refresh_token, and error cases', async () => {
    const postToken = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // Unsupported grant_type
    let res = await postToken({ grant_type: 'client_credentials' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('unsupported_grant_type');
    expect(res.headers.get('cache-control')).toBe('no-store');

    // Invalid resource on token request
    res = await postToken({ grant_type: 'authorization_code', resource: 'https://wrong-origin.example' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_target');

    // authorization_code missing params
    res = await postToken({ grant_type: 'authorization_code' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_request');

    // authorization_code invalid code
    res = await postToken({
      grant_type: 'authorization_code',
      code: 'nope',
      redirect_uri: 'http://127.0.0.1:9999/cb',
      client_id: 'c1',
      code_verifier: 'v',
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_grant');

    const verifier = 'token-pkce-verifier-1234567890abcdefghijk';
    const challenge = pkceChallenge(verifier);
    const makeCode = (resources?: string[]) =>
      issueAuthorizationCode({
        clientId: 'client-tok',
        redirectUri: 'http://127.0.0.1:9999/cb',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        scope: 'mcp:tools lm:read',
        resources,
        user: { id: 'u1', username: 'alice', displayName: 'Alice' },
      });

    // client_id mismatch
    res = await postToken({
      grant_type: 'authorization_code',
      code: makeCode(),
      redirect_uri: 'http://127.0.0.1:9999/cb',
      client_id: 'wrong-client',
      code_verifier: verifier,
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error_description).toContain('client_id mismatch');

    // redirect_uri mismatch
    res = await postToken({
      grant_type: 'authorization_code',
      code: makeCode(),
      redirect_uri: 'http://127.0.0.1:9999/other',
      client_id: 'client-tok',
      code_verifier: verifier,
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error_description).toContain('redirect_uri mismatch');

    // PKCE failure
    res = await postToken({
      grant_type: 'authorization_code',
      code: makeCode(),
      redirect_uri: 'http://127.0.0.1:9999/cb',
      client_id: 'client-tok',
      code_verifier: 'wrong-verifier',
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error_description).toContain('PKCE');

    // Resource mismatch (code authorized for baseUrl/mcp, token asks for baseUrl)
    res = await postToken({
      grant_type: 'authorization_code',
      code: makeCode([`${baseUrl}/mcp`]),
      redirect_uri: 'http://127.0.0.1:9999/cb',
      client_id: 'client-tok',
      code_verifier: verifier,
      resource: baseUrl,
    });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_target');

    // Valid authorization_code exchange
    res = await postToken({
      grant_type: 'authorization_code',
      code: makeCode([baseUrl]),
      redirect_uri: 'http://127.0.0.1:9999/cb',
      client_id: 'client-tok',
      code_verifier: verifier,
      resource: baseUrl,
    });
    expect(res.status).toBe(200);
    const tokenBody = await res.json() as any;
    expect(tokenBody.access_token).toBeTruthy();
    expect(tokenBody.refresh_token).toBeTruthy();
    expect(tokenBody.token_type).toBe('Bearer');

    // refresh_token missing
    res = await postToken({ grant_type: 'refresh_token' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_request');

    // refresh_token invalid
    res = await postToken({ grant_type: 'refresh_token', refresh_token: 'bad-rt' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_grant');

    // refresh_token client_id mismatch
    const rtMismatch = issueRefreshToken({
      clientId: 'client-a',
      scope: 'mcp:tools',
      user: { id: 'u1', username: 'alice' },
    });
    res = await postToken({ grant_type: 'refresh_token', refresh_token: rtMismatch, client_id: 'client-b' });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error_description).toContain('client_id mismatch');

    // refresh_token resource mismatch
    const rtRes = issueRefreshToken({
      clientId: 'client-a',
      scope: 'mcp:tools',
      resources: [`${baseUrl}/mcp`],
      user: { id: 'u1', username: 'alice' },
    });
    res = await postToken({ grant_type: 'refresh_token', refresh_token: rtRes, resource: baseUrl });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe('invalid_target');

    // Valid refresh_token rotation
    res = await postToken({
      grant_type: 'refresh_token',
      refresh_token: tokenBody.refresh_token,
      client_id: 'client-tok',
      resource: baseUrl,
    });
    expect(res.status).toBe(200);
    const refreshed = await res.json() as any;
    expect(refreshed.access_token).toBeTruthy();
    expect(refreshed.refresh_token).toBeTruthy();
    expect(refreshed.refresh_token).not.toBe(tokenBody.refresh_token);
  });
});
