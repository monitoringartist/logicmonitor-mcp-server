/**
 * OAuth 2.1 Authorization Server & Passport IdP Routes
 */

import { Express, Request, Response, NextFunction, RequestHandler } from 'express';
import crypto from 'crypto';
import passport from 'passport';
import { getRefreshTokenFunction, OAuthUser } from '../utils/core/oauth-strategy.js';
import { JWTValidator } from '../utils/core/jwt-validator.js';
import { ScopeManager } from '../utils/core/scope-manager.js';
import {
  registerSession,
  registerRefreshCallback,
  removeSession,
  TokenData,
} from '../utils/core/token-refresh.js';
import {
  registerClient,
  getClient,
  issueAuthorizationCode,
  consumeAuthorizationCode,
  issueRefreshToken,
  consumeRefreshToken,
  revokeRefreshTokenFamily,
  verifyPkceS256,
  validateRedirectUri,
  buildProtectedResourceMetadata,
  buildAuthorizationServerMetadata,
  createTransactionId,
  storePendingAuthorization,
  consumePendingAuthorization,
  storePendingConsent,
  getPendingConsent,
  consumePendingConsent,
  PENDING_AUTH_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
  PendingAuthorization,
} from '../utils/core/oauth-as.js';
import {
  processResourceParameter,
  validateResourceMatch,
  determineAudience,
} from '../utils/core/resource-validator.js';
import { OAuthConfig } from '../utils/core/cli-config.js';
import { escapeHtml, fingerprintId, LoggerFn } from './logger.js';

// Cookie used to carry the OAuth 2.1 transaction id across the IdP round-trip.
// Kept separate from the Express session so it survives Passport's session
// regeneration on successful login.
const OAUTH_TX_COOKIE = 'mcp_oauth_tx';
const OAUTH_CONSENT_COOKIE = 'mcp_oauth_consent';

const SCOPES_SUPPORTED = [
  'mcp:tools',
  'lm:read', 'lm:write', 'lm:admin',
  'lm:alerts:read', 'lm:alerts:write',
  'lm:devices:read', 'lm:devices:write',
  'lm:dashboards:read', 'lm:dashboards:write',
  'lm:reports:read',
  'lm:users:manage',
];

const DEFAULT_READ_SCOPES = [
  'mcp:tools',
  'lm:read',
  'lm:alerts:read',
  'lm:devices:read',
  'lm:dashboards:read',
  'lm:reports:read',
];

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Intersect requested OAuth scopes with the server's allowed scopes (enforcing
 * `readOnly` so write/admin scopes can never be granted in read-only mode).
 * If the client omitted `scope`, defaults to least-privilege read scopes.
 */
export function resolveGrantedScope(
  requestedScope: string | undefined,
  allowedScopes: readonly string[],
): string {
  const allowedSet = new Set(allowedScopes);
  const requested = ScopeManager.parseScopes(requestedScope);

  if (requested.length === 0) {
    const fallback = DEFAULT_READ_SCOPES.filter(s => allowedSet.has(s));
    return fallback.length > 0 ? fallback.join(' ') : 'mcp:tools';
  }

  const matched = requested.filter(s => allowedSet.has(s));
  if (matched.length === 0) {
    return 'mcp:tools';
  }
  if (!matched.includes('mcp:tools') && allowedSet.has('mcp:tools')) {
    matched.unshift('mcp:tools');
  }
  return Array.from(new Set(matched)).join(' ');
}

export interface OAuthRoutesDeps {
  oauthConfig: OAuthConfig;
  baseUrl: string;
  jwtValidator: JWTValidator;
  authLimiter: RequestHandler;
  loginLimiter: RequestHandler;
  ensureAuthenticated: RequestHandler;
  log: LoggerFn;
  onLogout?: (sessionId: string) => void;
  /** When true, write/admin scopes are omitted from discovery and never granted. */
  readOnly?: boolean;
  /** Set `Secure` attribute on OAuth transaction/consent cookies (HTTPS / production). */
  useSecureCookies?: boolean;
}

/**
 * Registers Passport OAuth login/callback/logout routes, CSRF token route,
 * explicit user consent route, and OAuth 2.1 Authorization Server
 * discovery/DCR/authorize/token endpoints.
 */
export function registerOAuthRoutes(app: Express, deps: OAuthRoutesDeps): void {
  const {
    oauthConfig,
    baseUrl,
    jwtValidator,
    authLimiter,
    loginLimiter,
    ensureAuthenticated,
    log,
    onLogout,
    readOnly = false,
    useSecureCookies = process.env.NODE_ENV === 'production' || baseUrl.startsWith('https://'),
  } = deps;

  const allowedScopes = readOnly
    ? SCOPES_SUPPORTED.filter(scope => !ScopeManager.isWriteScope(scope))
    : SCOPES_SUPPORTED;

  const scopeArray = oauthConfig.scope ? oauthConfig.scope.split(',') : undefined;
  app.get('/auth/login', loginLimiter, passport.authenticate(oauthConfig.provider, { scope: scopeArray }));

  app.get(
    '/auth/callback',
    passport.authenticate(oauthConfig.provider, { failureRedirect: '/' }),
    (req: Request, res: Response) => {
      if (req.user && req.session) {
        const user = req.user as OAuthUser;
        const sessionId = req.session.id || req.sessionID;

        const tokenData: TokenData = {
          accessToken: user.tokens.accessToken,
          refreshToken: user.tokens.refreshToken,
          expiresAt: user.tokens.expiresAt,
          tokenType: 'Bearer',
          scope: oauthConfig.scope,
        };

        registerSession(sessionId, user, tokenData);
        log('info', 'Session registered with token refresh', { provider: oauthConfig.provider });

        if (tokenData.refreshToken && oauthConfig.tokenRefreshEnabled) {
          const refreshFn = getRefreshTokenFunction(oauthConfig.provider);
          if (refreshFn) {
            registerRefreshCallback(sessionId, refreshFn);
            log('info', 'Token refresh enabled', { provider: oauthConfig.provider });
          }
        }
      }

      const transactionId: string | undefined = req.cookies?.[OAUTH_TX_COOKIE];
      const pending = transactionId ? consumePendingAuthorization(transactionId) : null;

      if (transactionId) {
        res.clearCookie(OAUTH_TX_COOKIE, { path: '/' });
      }

      if (pending && req.user) {
        const oauthUser = req.user as OAuthUser;
        const client = getClient(pending.clientId);
        const grantedScope = resolveGrantedScope(pending.scope, allowedScopes);
        const consentId = createTransactionId();
        const csrfNonce = createTransactionId();

        storePendingConsent(consentId, {
          clientId: pending.clientId,
          clientName: client?.clientName,
          redirectUri: pending.redirectUri,
          codeChallenge: pending.codeChallenge,
          codeChallengeMethod: pending.codeChallengeMethod,
          requestedScope: pending.scope,
          grantedScope,
          resources: pending.resources,
          state: pending.state,
          user: {
            id: oauthUser.id,
            username: oauthUser.username,
            displayName: oauthUser.displayName,
            email: oauthUser.email,
          },
          csrfNonce,
          createdAt: Date.now(),
        });

        res.cookie(OAUTH_CONSENT_COOKIE, consentId, {
          httpOnly: true,
          secure: useSecureCookies,
          sameSite: 'lax',
          path: '/oauth/consent',
          maxAge: PENDING_AUTH_TTL_MS,
        });

        log('info', 'Redirecting authenticated user to OAuth consent screen', {
          clientId: pending.clientId,
          user: oauthUser.username || oauthUser.id,
          consentTag: fingerprintId(consentId),
        });
        return res.redirect('/oauth/consent');
      }

      if (transactionId && !pending) {
        log('warn', 'OAuth callback had transaction cookie but no matching pending authorization (expired or already consumed)', {
          txTag: fingerprintId(transactionId),
        });
      }

      res.redirect('/');
    },
  );

  // Explicit OAuth 2.1 User Consent Screen (prevents silent authorization hijacking / confused deputy)
  app.get('/oauth/consent', authLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");

    const consentId: string | undefined = req.cookies?.[OAUTH_CONSENT_COOKIE];
    const pending = consentId ? getPendingConsent(consentId) : null;
    if (!pending) {
      return res.status(400).send('Invalid or expired OAuth authorization request. Please restart authorization from your MCP client.');
    }

    const clientDisplay = escapeHtml(pending.clientName || pending.clientId);
    const redirectOrigin = escapeHtml(new URL(pending.redirectUri).origin);
    const redirectUriEscaped = escapeHtml(pending.redirectUri);
    const userDisplay = escapeHtml(pending.user.email || pending.user.username || pending.user.id);
    const scopes = ScopeManager.parseScopes(pending.grantedScope);
    const scopeItems = scopes
      .map(scope => `<li><code>${escapeHtml(scope)}</code> &mdash; ${escapeHtml(ScopeManager.getScopeDescription(scope))}</li>`)
      .join('');

    return res.status(200).type('html').send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Authorize MCP Client - LogicMonitor MCP Server</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 600px; margin: 48px auto; padding: 24px; line-height: 1.5; }
    .card { border: 1px solid #d0d7de; border-radius: 8px; padding: 24px; background: #fff; }
    .warn { background: #fff8c5; border: 1px solid #d4a72c; padding: 12px; border-radius: 6px; margin: 16px 0; }
    code { background: #f6f8fa; padding: 2px 6px; border-radius: 3px; }
    .actions { display: flex; gap: 12px; margin-top: 20px; }
    button { padding: 10px 18px; border-radius: 6px; border: 1px solid #ccc; cursor: pointer; font-size: 14px; }
    button.approve { background: #1f883d; color: #fff; border-color: #1f883d; }
    button.deny { background: #f6f8fa; color: #24292f; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize MCP Client</h1>
    <p><strong>${clientDisplay}</strong> is requesting access to your LogicMonitor MCP Server as <strong>${userDisplay}</strong>.</p>
    <div class="warn">
      <strong>Redirect destination:</strong> <code>${redirectOrigin}</code><br>
      <small>Full callback URI: <code>${redirectUriEscaped}</code></small>
    </div>
    <h2>Permissions to be granted</h2>
    <ul>${scopeItems}</ul>
    <form method="POST" action="/oauth/consent">
      <input type="hidden" name="csrf_nonce" value="${escapeHtml(pending.csrfNonce)}" />
      <div class="actions">
        <button type="submit" name="decision" value="approve" class="approve">Approve</button>
        <button type="submit" name="decision" value="deny" class="deny">Deny</button>
      </div>
    </form>
  </div>
</body>
</html>`);
  });

  app.post('/oauth/consent', authLimiter, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

    const consentId: string | undefined = req.cookies?.[OAUTH_CONSENT_COOKIE];
    const pending = consentId ? getPendingConsent(consentId) : null;
    if (!consentId || !pending) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Invalid or expired OAuth consent session',
      });
    }

    const submittedNonce = typeof req.body?.csrf_nonce === 'string' ? req.body.csrf_nonce : '';
    if (!submittedNonce || !constantTimeEquals(submittedNonce, pending.csrfNonce)) {
      return res.status(403).json({
        error: 'invalid_request',
        error_description: 'CSRF validation failed for consent submission',
      });
    }

    const consumed = consumePendingConsent(consentId);
    res.clearCookie(OAUTH_CONSENT_COOKIE, { path: '/oauth/consent' });
    if (!consumed) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Consent session expired or already consumed',
      });
    }

    const decision = req.body?.decision;
    const redirectUrl = new URL(consumed.redirectUri);

    if (decision !== 'approve') {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('error_description', 'User denied the authorization request');
      if (consumed.state) redirectUrl.searchParams.set('state', consumed.state);
      log('info', 'User denied OAuth authorization request', {
        clientId: consumed.clientId,
        user: consumed.user.username || consumed.user.id,
      });
      return res.redirect(redirectUrl.toString());
    }

    const code = issueAuthorizationCode({
      clientId: consumed.clientId,
      redirectUri: consumed.redirectUri,
      codeChallenge: consumed.codeChallenge,
      codeChallengeMethod: consumed.codeChallengeMethod,
      scope: consumed.grantedScope,
      resources: consumed.resources,
      user: consumed.user,
    });

    redirectUrl.searchParams.set('code', code);
    if (consumed.state) redirectUrl.searchParams.set('state', consumed.state);

    log('info', 'Issued authorization code to MCP client after user consent', {
      clientId: consumed.clientId,
      user: consumed.user.username || consumed.user.id,
      scope: consumed.grantedScope,
    });
    return res.redirect(redirectUrl.toString());
  });

  app.get('/logout', authLimiter, (req: Request, res: Response) => {
    const sessionId = (req.session as any)?.id || req.sessionID;
    req.logout(() => {
      if (sessionId) {
        removeSession(sessionId);
        onLogout?.(sessionId);
      }
      res.redirect('/');
    });
  });

  app.get('/csrf-token', authLimiter, ensureAuthenticated, (req: Request, res: Response) => {
    res.json({
      csrfToken: res.locals._csrf || (req as any).csrfToken?.() || null,
    });
  });

  // Discovery: RFC 9728 Protected Resource Metadata & RFC 8414 Authorization Server Metadata
  app.get('/.well-known/oauth-protected-resource', (_req: Request, res: Response) => {
    res.json(buildProtectedResourceMetadata(baseUrl, allowedScopes));
  });

  app.get('/.well-known/oauth-authorization-server', (_req: Request, res: Response) => {
    res.json(buildAuthorizationServerMetadata(baseUrl, allowedScopes));
  });

  // RFC 7591 Dynamic Client Registration (strict redirect_uri validation)
  app.post('/oauth/register', authLimiter, (req: Request, res: Response) => {
    const body = req.body || {};
    const redirectUris: unknown = body.redirect_uris;
    const clientName: unknown = body.client_name;
    const scope: unknown = body.scope;

    if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
      return res.status(400).json({
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uris (non-empty array) is required',
      });
    }

    for (const uri of redirectUris) {
      if (typeof uri !== 'string') {
        return res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be strings',
        });
      }
      const check = validateRedirectUri(uri, oauthConfig.allowedRedirectHosts);
      if (!check.valid) {
        return res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: check.reason || `invalid redirect_uri: ${uri}`,
        });
      }
    }

    const reg = registerClient({
      redirectUris: redirectUris as string[],
      clientName: typeof clientName === 'string' ? clientName : undefined,
      scope: typeof scope === 'string' ? scope : undefined,
    });

    log('info', 'OAuth client registered', {
      clientId: reg.clientId,
      clientName: reg.clientName,
      redirectUris: reg.redirectUris,
    });

    res.status(201).json({
      client_id: reg.clientId,
      client_id_issued_at: reg.clientIdIssuedAt,
      redirect_uris: reg.redirectUris,
      client_name: reg.clientName,
      token_endpoint_auth_method: reg.tokenEndpointAuthMethod,
      grant_types: reg.grantTypes,
      response_types: reg.responseTypes,
      scope: reg.scope,
    });
  });

  // Authorization endpoint (OAuth 2.1 + PKCE + RFC 8707)
  app.get('/oauth/authorize', loginLimiter, (req: Request, res: Response, next: NextFunction) => {
    const {
      response_type,
      client_id,
      redirect_uri,
      code_challenge,
      code_challenge_method,
      scope,
      state,
    } = req.query as Record<string, string | undefined>;

    if (!client_id) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'client_id required' });
    }
    const client = getClient(client_id);
    if (!client) {
      return res.status(400).json({ error: 'invalid_client', error_description: 'unknown client_id' });
    }
    if (!redirect_uri || !client.redirectUris.includes(redirect_uri)) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'redirect_uri not registered' });
    }

    const redirectWithError = (err: string, description: string) => {
      const url = new URL(redirect_uri);
      url.searchParams.set('error', err);
      url.searchParams.set('error_description', description);
      if (state) url.searchParams.set('state', state);
      return res.redirect(url.toString());
    };

    if (response_type !== 'code') {
      return redirectWithError('unsupported_response_type', 'only response_type=code is supported');
    }
    if (!code_challenge) {
      return redirectWithError('invalid_request', 'code_challenge is required (PKCE)');
    }
    if (code_challenge_method !== 'S256') {
      return redirectWithError('invalid_request', 'code_challenge_method must be S256');
    }

    const resourceParam = req.query.resource as string | string[] | undefined;
    const resourceValidation = processResourceParameter(resourceParam, baseUrl, (req as any).requestId);
    if (!resourceValidation.valid) {
      return redirectWithError(
        resourceValidation.error || 'invalid_target',
        resourceValidation.error_description || 'Invalid resource parameter',
      );
    }

    const transactionId = createTransactionId();
    const pendingAuth: PendingAuthorization = {
      clientId: client_id,
      redirectUri: redirect_uri,
      codeChallenge: code_challenge,
      codeChallengeMethod: 'S256',
      scope: scope || '',
      ...(resourceValidation.resources.length > 0 ? { resources: resourceValidation.resources } : {}),
      state,
      createdAt: Date.now(),
    };
    storePendingAuthorization(transactionId, pendingAuth);

    res.cookie(OAUTH_TX_COOKIE, transactionId, {
      httpOnly: true,
      secure: useSecureCookies,
      sameSite: 'lax',
      path: '/',
      maxAge: PENDING_AUTH_TTL_MS,
    });

    log('info', 'Starting MCP-client OAuth authorization', {
      clientId: client_id,
      redirectUri: redirect_uri,
      scope: scope || '(default)',
      txTag: fingerprintId(transactionId),
    });

    return passport.authenticate(oauthConfig.provider, { scope: scopeArray })(req, res, next);
  });

  // Token endpoint (authorization_code + refresh_token + RFC 8707)
  app.post('/oauth/token', authLimiter, (req: Request, res: Response) => {
    const body = req.body || {};
    const grant_type = body.grant_type;

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    const tokenResourceParam = body.resource as string | string[] | undefined;
    const tokenResourceValidation = processResourceParameter(tokenResourceParam, baseUrl, (req as any).requestId);
    if (!tokenResourceValidation.valid) {
      return res.status(400).json({
        error: tokenResourceValidation.error || 'invalid_target',
        error_description: tokenResourceValidation.error_description || 'Invalid resource parameter',
      });
    }
    const requestedResources = tokenResourceValidation.resources.length > 0
      ? tokenResourceValidation.resources
      : undefined;

    const issueTokenPair = (
      clientId: string,
      scope: string,
      user: { id: string; username?: string; displayName?: string; email?: string },
      aud?: string | string[],
      resources?: string[],
      familyId?: string,
    ) => {
      const accessToken = jwtValidator.createToken({
        sub: user.id,
        scope,
        ...(aud ? { aud } : {}),
        user: {
          id: user.id,
          username: user.username || user.email || user.id,
          displayName: user.displayName,
          email: user.email,
        },
        client_id: clientId,
      });
      const refreshToken = issueRefreshToken({ clientId, scope, resources, user, familyId });
      return {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: refreshToken,
        refresh_token_expires_in: Math.floor(REFRESH_TOKEN_TTL_MS / 1000),
        scope,
      };
    };

    if (grant_type === 'authorization_code') {
      const { code, redirect_uri, client_id, code_verifier } = body;

      if (!code || !redirect_uri || !client_id || !code_verifier) {
        return res.status(400).json({
          error: 'invalid_request',
          error_description: 'code, redirect_uri, client_id and code_verifier are required',
        });
      }

      const record = consumeAuthorizationCode(code);
      if (!record) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'code invalid or expired' });
      }
      if (record.clientId !== client_id) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'client_id mismatch' });
      }
      if (record.redirectUri !== redirect_uri) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
      }
      if (!verifyPkceS256(code_verifier, record.codeChallenge)) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
      }

      const resourceMatch = validateResourceMatch(requestedResources, record.resources);
      if (!resourceMatch.valid) {
        return res.status(400).json({
          error: 'invalid_target',
          error_description: resourceMatch.error || 'Requested resource was not authorized',
        });
      }
      const audience = determineAudience(requestedResources, record.resources, baseUrl);
      const tokens = issueTokenPair(record.clientId, record.scope, record.user, audience, record.resources);

      log('info', 'Issued access+refresh tokens to MCP client (authorization_code)', {
        clientId: record.clientId,
        user: record.user.username || record.user.id,
        scope: record.scope,
      });

      return res.json(tokens);
    }

    if (grant_type === 'refresh_token') {
      const { refresh_token, client_id } = body;

      if (!refresh_token || !client_id) {
        return res.status(400).json({
          error: 'invalid_request',
          error_description: 'refresh_token and client_id are required',
        });
      }

      const record = consumeRefreshToken(refresh_token);
      if (!record) {
        return res.status(400).json({
          error: 'invalid_grant',
          error_description: 'refresh_token invalid, expired, or revoked',
        });
      }
      if (record.clientId !== client_id) {
        // Bound public-client refresh token presented with wrong client_id: revoke family.
        revokeRefreshTokenFamily(record.familyId);
        return res.status(400).json({
          error: 'invalid_grant',
          error_description: 'client_id mismatch',
        });
      }

      const resourceMatch = validateResourceMatch(requestedResources, record.resources);
      if (!resourceMatch.valid) {
        return res.status(400).json({
          error: 'invalid_target',
          error_description: resourceMatch.error || 'Requested resource was not authorized',
        });
      }
      const audience = determineAudience(requestedResources, record.resources, baseUrl);
      const tokens = issueTokenPair(
        record.clientId,
        record.scope,
        record.user,
        audience,
        record.resources,
        record.familyId,
      );

      log('info', 'Refreshed access token for MCP client (refresh_token)', {
        clientId: record.clientId,
        user: record.user.username || record.user.id,
        scope: record.scope,
      });

      return res.json(tokens);
    }

    return res.status(400).json({
      error: 'unsupported_grant_type',
      error_description: `grant_type "${grant_type}" is not supported`,
    });
  });
}
