/**
 * OAuth 2.1 Authorization Server helpers
 *
 * Implements the AS surface expected by Claude's remote MCP connector:
 *   - RFC 9728 Protected Resource Metadata (discovery)
 *   - RFC 8414 Authorization Server Metadata (discovery)
 *   - RFC 7591 Dynamic Client Registration
 *   - OAuth 2.1 authorization code flow with PKCE (RFC 7636, S256)
 *
 * State is held in memory. Sufficient for a single-replica deployment;
 * a multi-replica deployment needs Redis-backed storage.
 */

import crypto from 'crypto';

// ------------------------------------------------------------------
// Types
// ------------------------------------------------------------------

export interface ClientRegistration {
  clientId: string;
  clientIdIssuedAt: number; // epoch seconds
  redirectUris: string[];
  clientName?: string;
  tokenEndpointAuthMethod: 'none'; // public client with PKCE only
  grantTypes: string[];
  responseTypes: string[];
  scope?: string;
}

export interface PendingAuthorization {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  resources?: string[];
  state?: string;
  createdAt: number; // epoch ms
}

export interface AuthorizationCode {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  resources?: string[];
  user: {
    id: string;
    username?: string;
    displayName?: string;
    email?: string;
  };
  createdAt: number; // epoch ms
  consumed: boolean;
}

export interface PendingConsent {
  clientId: string;
  clientName?: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  requestedScope: string;
  grantedScope: string;
  resources?: string[];
  state?: string;
  user: AuthorizationCode['user'];
  csrfNonce: string;
  createdAt: number; // epoch ms
}

export interface RefreshToken {
  token: string;
  familyId: string;
  clientId: string;
  scope: string;
  resources?: string[];
  user: {
    id: string;
    username?: string;
    displayName?: string;
    email?: string;
  };
  createdAt: number; // epoch ms
  expiresAt: number; // epoch ms
  revoked: boolean;
}

// ------------------------------------------------------------------
// TTLs & Bounds
// ------------------------------------------------------------------

const PENDING_AUTH_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AUTH_CODE_TTL_MS = 60 * 1000; // 60 seconds (single-use)
const CLIENT_TTL_MS = 24 * 60 * 60 * 1000 * 30; // 30 days (registrations)
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export const MAX_REGISTERED_CLIENTS = 1_000;
export const MAX_AUTH_CODES = 5_000;
export const MAX_PENDING_AUTHORIZATIONS = 5_000;
export const MAX_PENDING_CONSENTS = 5_000;
export const MAX_REFRESH_TOKENS = 10_000;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// ------------------------------------------------------------------
// In-memory stores (bounded with FIFO eviction + TTL cleanup)
// ------------------------------------------------------------------

const clients = new Map<string, ClientRegistration>();
const authCodes = new Map<string, AuthorizationCode>();
const pendingAuthorizations = new Map<string, PendingAuthorization>();
const pendingConsents = new Map<string, PendingConsent>();
const refreshTokens = new Map<string, RefreshToken>();

function enforceMaxEntries<K, V>(map: Map<K, V>, maxEntries: number): void {
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

// ------------------------------------------------------------------
// Redirect URI validation (RFC 7591 / OAuth 2.1 §2.3)
// ------------------------------------------------------------------

/**
 * Validates an OAuth redirect_uri:
 * - Must be a syntactically valid absolute URL without fragment or userinfo
 * - Must use `https:`, OR `http:` strictly for loopback hosts (`localhost`, `127.0.0.1`, `[::1]`)
 * - Rejects dangerous schemes (`javascript:`, `data:`, `file:`, non-loopback `http:`)
 * - When `allowedHosts` is non-empty, the hostname must match an entry (case-insensitive)
 */
export function validateRedirectUri(
  uri: string,
  allowedHosts?: readonly string[],
): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return { valid: false, reason: 'malformed redirect_uri' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'redirect_uri must not contain credentials' };
  }

  if (parsed.hash) {
    return { valid: false, reason: 'redirect_uri must not contain a fragment' };
  }

  const hostLower = parsed.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(hostLower);

  if (parsed.protocol === 'https:') {
    if (!hostLower) {
      return { valid: false, reason: 'redirect_uri must include a hostname' };
    }
  } else if (parsed.protocol === 'http:') {
    if (!isLoopback) {
      return { valid: false, reason: 'non-loopback redirect_uri must use https' };
    }
  } else {
    return { valid: false, reason: `disallowed redirect_uri scheme "${parsed.protocol}"` };
  }

  if (allowedHosts && allowedHosts.length > 0) {
    const normalizedAllowed = new Set(allowedHosts.map(h => h.trim().toLowerCase()).filter(Boolean));
    if (normalizedAllowed.size > 0 && !normalizedAllowed.has(hostLower)) {
      return { valid: false, reason: `redirect_uri host "${hostLower}" is not in OAUTH_ALLOWED_REDIRECT_HOSTS` };
    }
  }

  return { valid: true };
}

// ------------------------------------------------------------------
// Pending authorization & consent storage (server-side)
// ------------------------------------------------------------------
//
// pendingAuth MUST NOT live in req.session: Passport >= 0.6 regenerates
// the session on successful req.login() for session-fixation defence, so
// anything stashed in the session before the IdP round-trip is gone by
// the time /auth/callback runs. Instead we store server-side keyed by
// a random transactionId that we carry across the IdP redirect in a
// short-lived, HttpOnly cookie that Passport never touches.

export function createTransactionId(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function storePendingAuthorization(
  transactionId: string,
  authz: PendingAuthorization,
): void {
  pendingAuthorizations.set(transactionId, authz);
  enforceMaxEntries(pendingAuthorizations, MAX_PENDING_AUTHORIZATIONS);
}

export function consumePendingAuthorization(
  transactionId: string,
): PendingAuthorization | null {
  const record = pendingAuthorizations.get(transactionId);
  if (!record) return null;
  pendingAuthorizations.delete(transactionId);
  if (Date.now() - record.createdAt > PENDING_AUTH_TTL_MS) {
    return null;
  }
  return record;
}

export function storePendingConsent(consentId: string, consent: PendingConsent): void {
  pendingConsents.set(consentId, consent);
  enforceMaxEntries(pendingConsents, MAX_PENDING_CONSENTS);
}

export function getPendingConsent(consentId: string): PendingConsent | null {
  const record = pendingConsents.get(consentId);
  if (!record) return null;
  if (Date.now() - record.createdAt > PENDING_AUTH_TTL_MS) {
    pendingConsents.delete(consentId);
    return null;
  }
  return record;
}

export function consumePendingConsent(consentId: string): PendingConsent | null {
  const record = pendingConsents.get(consentId);
  if (!record) return null;
  pendingConsents.delete(consentId);
  if (Date.now() - record.createdAt > PENDING_AUTH_TTL_MS) {
    return null;
  }
  return record;
}

// ------------------------------------------------------------------
// Client registration
// ------------------------------------------------------------------

export function registerClient(input: {
  redirectUris: string[];
  clientName?: string;
  scope?: string;
}): ClientRegistration {
  const clientId = `mcp-${crypto.randomBytes(16).toString('hex')}`;

  const registration: ClientRegistration = {
    clientId,
    clientIdIssuedAt: Math.floor(Date.now() / 1000),
    redirectUris: input.redirectUris,
    clientName: input.clientName,
    tokenEndpointAuthMethod: 'none',
    grantTypes: ['authorization_code', 'refresh_token'],
    responseTypes: ['code'],
    scope: input.scope,
  };

  clients.set(clientId, registration);
  enforceMaxEntries(clients, MAX_REGISTERED_CLIENTS);
  return registration;
}

export function getClient(clientId: string): ClientRegistration | undefined {
  return clients.get(clientId);
}

// ------------------------------------------------------------------
// Authorization codes
// ------------------------------------------------------------------

export function issueAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  resources?: string[];
  user: AuthorizationCode['user'];
}): string {
  const code = crypto.randomBytes(32).toString('hex');
  authCodes.set(code, {
    code,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: input.codeChallengeMethod,
    scope: input.scope,
    ...(input.resources ? { resources: input.resources } : {}),
    user: input.user,
    createdAt: Date.now(),
    consumed: false,
  });
  enforceMaxEntries(authCodes, MAX_AUTH_CODES);
  return code;
}

export function consumeAuthorizationCode(code: string): AuthorizationCode | null {
  const record = authCodes.get(code);
  if (!record) return null;
  if (record.consumed) return null;
  if (Date.now() - record.createdAt > AUTH_CODE_TTL_MS) {
    authCodes.delete(code);
    return null;
  }
  record.consumed = true;
  // Keep briefly for replay detection visibility, then let cleanup expire it.
  return record;
}

// ------------------------------------------------------------------
// Refresh tokens (rotating, opaque, with family-wide reuse detection)
// ------------------------------------------------------------------
//
// Rotating refresh tokens: each refresh issues a fresh access+refresh
// pair in the same `familyId`, and marks the old refresh token revoked.
// If a revoked refresh token is ever replayed (OAuth 2.1 §4.3.1), the
// entire token family is immediately revoked to contain theft.

export function issueRefreshToken(input: {
  clientId: string;
  scope: string;
  resources?: string[];
  user: RefreshToken['user'];
  familyId?: string;
}): string {
  const token = crypto.randomBytes(32).toString('hex');
  const familyId = input.familyId || crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  refreshTokens.set(token, {
    token,
    familyId,
    clientId: input.clientId,
    scope: input.scope,
    ...(input.resources ? { resources: input.resources } : {}),
    user: input.user,
    createdAt: now,
    expiresAt: now + REFRESH_TOKEN_TTL_MS,
    revoked: false,
  });
  enforceMaxEntries(refreshTokens, MAX_REFRESH_TOKENS);
  return token;
}

/**
 * Revoke every refresh token belonging to `familyId` (used on token replay).
 * Returns the number of tokens revoked.
 */
export function revokeRefreshTokenFamily(familyId: string): number {
  let count = 0;
  refreshTokens.forEach((record) => {
    if (record.familyId === familyId && !record.revoked) {
      record.revoked = true;
      count++;
    }
  });
  return count;
}

/**
 * Look up and consume a refresh token. Returns the record on success
 * (and marks it revoked so subsequent uses fail), null otherwise.
 *
 * When a previously rotated/revoked token is replayed, revokes the entire
 * token family (`familyId`) per OAuth 2.1 §4.3.1 before returning null.
 * Caller MUST treat any null as `invalid_grant`.
 */
export function consumeRefreshToken(token: string): RefreshToken | null {
  const record = refreshTokens.get(token);
  if (!record) return null;
  if (record.revoked) {
    // Reuse of a rotated/revoked refresh token -> revoke entire token family.
    revokeRefreshTokenFamily(record.familyId);
    return null;
  }
  if (Date.now() > record.expiresAt) {
    refreshTokens.delete(token);
    return null;
  }
  record.revoked = true;
  // Keep briefly so replay detection can revoke the family if this token is reused.
  return record;
}

// ------------------------------------------------------------------
// PKCE
// ------------------------------------------------------------------

/**
 * Verify that SHA256(verifier) base64url-encoded equals the stored challenge.
 * RFC 7636 §4.6.
 */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  const hash = crypto.createHash('sha256').update(verifier).digest();
  const computed = base64UrlEncode(hash);
  // Constant-time compare
  if (computed.length !== challenge.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(challenge));
  } catch {
    return false;
  }
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ------------------------------------------------------------------
// Metadata builders
// ------------------------------------------------------------------

export function buildProtectedResourceMetadata(baseUrl: string, scopesSupported: string[]) {
  return {
    resource: baseUrl,
    authorization_servers: [baseUrl],
    scopes_supported: scopesSupported,
    bearer_methods_supported: ['header'],
    resource_documentation: `${baseUrl}/`,
  };
}

export function buildAuthorizationServerMetadata(baseUrl: string, scopesSupported: string[]) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], // public clients w/ PKCE
    scopes_supported: scopesSupported,
    service_documentation: `${baseUrl}/`,
  };
}

// ------------------------------------------------------------------
// Periodic cleanup
// ------------------------------------------------------------------

export function cleanupExpired(): {
  codes: number;
  clients: number;
  pending: number;
  refresh: number;
} {
  const now = Date.now();
  let expiredCodes = 0;
  authCodes.forEach((record, code) => {
    if (now - record.createdAt > AUTH_CODE_TTL_MS) {
      authCodes.delete(code);
      expiredCodes++;
    }
  });

  let expiredClients = 0;
  clients.forEach((reg, id) => {
    if (now - reg.clientIdIssuedAt * 1000 > CLIENT_TTL_MS) {
      clients.delete(id);
      expiredClients++;
    }
  });

  let expiredPending = 0;
  pendingAuthorizations.forEach((record, txId) => {
    if (now - record.createdAt > PENDING_AUTH_TTL_MS) {
      pendingAuthorizations.delete(txId);
      expiredPending++;
    }
  });
  pendingConsents.forEach((record, consentId) => {
    if (now - record.createdAt > PENDING_AUTH_TTL_MS) {
      pendingConsents.delete(consentId);
      expiredPending++;
    }
  });

  // Drop refresh tokens that are either expired or revoked + older than
  // a grace window (so we don't keep revoked rotated tokens forever).
  let expiredRefresh = 0;
  const REVOKED_GRACE_MS = 24 * 60 * 60 * 1000;
  refreshTokens.forEach((record, token) => {
    if (now > record.expiresAt) {
      refreshTokens.delete(token);
      expiredRefresh++;
    } else if (record.revoked && now - record.createdAt > REVOKED_GRACE_MS) {
      refreshTokens.delete(token);
      expiredRefresh++;
    }
  });

  return {
    codes: expiredCodes,
    clients: expiredClients,
    pending: expiredPending,
    refresh: expiredRefresh,
  };
}

export function startOAuthCleanup(intervalMs: number = 5 * 60 * 1000): NodeJS.Timeout {
  return setInterval(() => {
    const { codes, clients: removedClients, pending, refresh } = cleanupExpired();
    if (codes > 0 || removedClients > 0 || pending > 0 || refresh > 0) {
      // Use console.error to avoid coupling to the server's log function
      console.error(
        `[oauth-as] cleanup: removed ${codes} codes, ${removedClients} clients, ${pending} pending, ${refresh} refresh`,
      );
    }
  }, intervalMs);
}

// ------------------------------------------------------------------
// Pending authorization helpers (operate on express-session)
// ------------------------------------------------------------------

export { PENDING_AUTH_TTL_MS };
