/**
 * Generic OAuth Strategy Factory
 * 
 * Creates Passport strategies for various OAuth/OIDC providers
 * Supports: GitHub, Google, Azure AD, Okta, Auth0, and custom providers
 */

import passport from 'passport';
import { Strategy as GitHubStrategy } from 'passport-github2';
import { Strategy as OAuth2Strategy } from 'passport-oauth2';
import { OAuthConfig } from './cli-config.js';

export interface OAuthUser {
  id: string;
  username?: string;
  displayName?: string;
  email?: string;
  avatarUrl?: string;
  provider: string;
  tokens: {
    accessToken: string;
    refreshToken?: string;
    expiresAt: number;
  };
  raw?: any; // Original profile data
}

/**
 * Configure Passport with the appropriate OAuth strategy based on provider
 */
export function configureOAuthStrategy(config: OAuthConfig): void {
  const strategy = createStrategy(config);
  // Register the strategy under the provider name so that
  // passport.authenticate('azure'|'google'|'okta'|'auth0'|'custom'|'github')
  // resolves correctly. Without this, passport-oauth2 registers under its
  // default name 'oauth2', causing "Unknown authentication strategy" 500s
  // at /auth/login for every non-github provider.
  passport.use(config.provider, strategy);

  // Serialize user for session storage
  passport.serializeUser((user: any, done) => {
    done(null, user);
  });

  // Deserialize user from session
  passport.deserializeUser((obj: any, done) => {
    done(null, obj);
  });
}

/**
 * Create the appropriate OAuth strategy based on provider
 */
function createStrategy(config: OAuthConfig): any {
  switch (config.provider) {
    case 'github':
      return createGitHubStrategy(config);
    
    case 'google':
      return createGoogleStrategy(config);
    
    case 'azure':
      return createAzureStrategy(config);
    
    case 'okta':
      return createOktaStrategy(config);
    
    case 'auth0':
      return createAuth0Strategy(config);
    
    case 'custom':
      return createCustomStrategy(config);
    
    default:
      throw new Error(`Unsupported OAuth provider: ${config.provider}`);
  }
}

/**
 * Evaluates whether an authenticated IdP user is authorized to access this MCP
 * server according to configured allowlists (`OAUTH_ALLOWED_EMAILS`,
 * `OAUTH_ALLOWED_DOMAINS`, `OAUTH_ALLOWED_USERS`).
 *
 * Public multi-tenant providers (`github`, `google`, or `azure` with `common`
 * tenant) fail closed unless an allowlist matches or `allowAnyUser: true` is
 * explicitly set.
 */
export function isOAuthUserAllowed(
  user: Pick<OAuthUser, 'id' | 'username' | 'email'>,
  config: OAuthConfig,
): boolean {
  const allowedEmails = config.allowedEmails?.map(e => e.toLowerCase()).filter(Boolean) ?? [];
  const allowedDomains = config.allowedDomains?.map(d => d.toLowerCase().replace(/^@/, '')).filter(Boolean) ?? [];
  const allowedUsers = config.allowedUsers?.map(u => u.toLowerCase()).filter(Boolean) ?? [];
  const hasAllowlist = allowedEmails.length > 0 || allowedDomains.length > 0 || allowedUsers.length > 0;

  if (hasAllowlist) {
    const email = user.email?.trim().toLowerCase();
    const username = user.username?.trim().toLowerCase();
    const id = user.id?.trim().toLowerCase();

    if (email && allowedEmails.includes(email)) {
      return true;
    }
    if (email && email.includes('@')) {
      const domain = email.split('@').pop();
      if (domain && allowedDomains.includes(domain)) {
        return true;
      }
    }
    if ((username && allowedUsers.includes(username)) || (id && allowedUsers.includes(id))) {
      return true;
    }
    return false;
  }

  const azureTenant = process.env.OAUTH_AZURE_TENANT_ID?.trim().toLowerCase();
  const isPublicMultiTenantIdp =
    config.provider === 'github' ||
    config.provider === 'google' ||
    (config.provider === 'azure' && (!azureTenant || azureTenant === 'common'));

  if (isPublicMultiTenantIdp) {
    return config.allowAnyUser === true;
  }

  return true;
}

function finalizeOAuthUser(user: OAuthUser, config: OAuthConfig, done: any): void {
  if (!user.id || typeof user.id !== 'string' || user.id.trim().length === 0) {
    return done(new Error(`OAuth provider "${config.provider}" did not return a valid user identifier`));
  }
  if (!isOAuthUserAllowed(user, config)) {
    return done(null, false, { message: 'User is not authorized to access this MCP server' });
  }
  return done(null, user);
}

/**
 * GitHub OAuth Strategy
 */
function createGitHubStrategy(config: OAuthConfig): GitHubStrategy {
  return new GitHubStrategy(
    {
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(',') || ['user:email'],
      state: true,
    } as any,
    (accessToken: string, refreshToken: string, profile: any, done: any) => {
      const user: OAuthUser = {
        id: profile?.id !== undefined && profile?.id !== null ? String(profile.id) : '',
        username: profile?.username,
        displayName: profile?.displayName,
        email: profile?.emails?.[0]?.value,
        avatarUrl: profile?.photos?.[0]?.value,
        provider: 'github',
        tokens: {
          accessToken,
          refreshToken,
          expiresAt: Date.now() + (3600 * 1000), // GitHub tokens typically expire in 1 hour
        },
        raw: profile,
      };
      return finalizeOAuthUser(user, config, done);
    },
  );
}

/**
 * Google OAuth Strategy
 */
function createGoogleStrategy(config: OAuthConfig): OAuth2Strategy {
  return new OAuth2Strategy(
    {
      authorizationURL: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenURL: 'https://oauth2.googleapis.com/token',
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(',') || ['profile', 'email'],
      state: true,
      pkce: true,
    },
    async (accessToken: string, refreshToken: string, params: any, _profile: any, done: any) => {
      try {
        // Fetch user profile from Google
        const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          return done(new Error(`Google userinfo request failed with HTTP ${response.status}`));
        }
        const googleProfile = await response.json();

        const user: OAuthUser = {
          id: googleProfile?.id !== undefined && googleProfile?.id !== null ? String(googleProfile.id) : '',
          username: googleProfile?.email?.split('@')[0],
          displayName: googleProfile?.name,
          email: googleProfile?.email,
          avatarUrl: googleProfile?.picture,
          provider: 'google',
          tokens: {
            accessToken,
            refreshToken,
            expiresAt: Date.now() + ((params.expires_in || 3600) * 1000),
          },
          raw: googleProfile,
        };
        return finalizeOAuthUser(user, config, done);
      } catch (error) {
        return done(error);
      }
    },
  );
}

/**
 * Azure AD OAuth Strategy
 */
function createAzureStrategy(config: OAuthConfig): OAuth2Strategy {
  const tenantId = process.env.OAUTH_AZURE_TENANT_ID?.trim();
  if (!tenantId) {
    throw new Error('OAUTH_AZURE_TENANT_ID is required for Azure provider');
  }
  
  return new OAuth2Strategy(
    {
      authorizationURL: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize`,
      tokenURL: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(',') || ['openid', 'profile', 'email'],
      state: true,
      pkce: true,
    },
    async (accessToken: string, refreshToken: string, params: any, _profile: any, done: any) => {
      try {
        // Fetch user profile from Microsoft Graph
        const response = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          return done(new Error(`Microsoft Graph userinfo request failed with HTTP ${response.status}`));
        }
        const azureProfile = await response.json();

        const user: OAuthUser = {
          id: azureProfile?.id !== undefined && azureProfile?.id !== null ? String(azureProfile.id) : '',
          username: azureProfile?.userPrincipalName?.split('@')[0],
          displayName: azureProfile?.displayName,
          email: azureProfile?.mail || azureProfile?.userPrincipalName,
          provider: 'azure',
          tokens: {
            accessToken,
            refreshToken,
            expiresAt: Date.now() + ((params.expires_in || 3600) * 1000),
          },
          raw: azureProfile,
        };
        return finalizeOAuthUser(user, config, done);
      } catch (error) {
        return done(error);
      }
    },
  );
}

/**
 * Okta OAuth Strategy
 */
function createOktaStrategy(config: OAuthConfig): OAuth2Strategy {
  const oktaDomain = process.env.OAUTH_OKTA_DOMAIN?.trim();
  if (!oktaDomain) {
    throw new Error('OAUTH_OKTA_DOMAIN is required for Okta provider');
  }

  return new OAuth2Strategy(
    {
      authorizationURL: `https://${oktaDomain}/oauth2/v1/authorize`,
      tokenURL: `https://${oktaDomain}/oauth2/v1/token`,
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(',') || ['openid', 'profile', 'email'],
      state: true,
      pkce: true,
    },
    async (accessToken: string, refreshToken: string, params: any, _profile: any, done: any) => {
      try {
        // Fetch user profile from Okta
        const response = await fetch(`https://${oktaDomain}/oauth2/v1/userinfo`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          return done(new Error(`Okta userinfo request failed with HTTP ${response.status}`));
        }
        const oktaProfile = await response.json();

        const user: OAuthUser = {
          id: oktaProfile?.sub !== undefined && oktaProfile?.sub !== null ? String(oktaProfile.sub) : '',
          username: oktaProfile?.preferred_username || oktaProfile?.email?.split('@')[0],
          displayName: oktaProfile?.name,
          email: oktaProfile?.email,
          provider: 'okta',
          tokens: {
            accessToken,
            refreshToken,
            expiresAt: Date.now() + ((params.expires_in || 3600) * 1000),
          },
          raw: oktaProfile,
        };
        return finalizeOAuthUser(user, config, done);
      } catch (error) {
        return done(error);
      }
    },
  );
}

/**
 * Auth0 OAuth Strategy
 */
function createAuth0Strategy(config: OAuthConfig): OAuth2Strategy {
  const auth0Domain = process.env.OAUTH_AUTH0_DOMAIN?.trim();
  if (!auth0Domain) {
    throw new Error('OAUTH_AUTH0_DOMAIN is required for Auth0 provider');
  }

  return new OAuth2Strategy(
    {
      authorizationURL: `https://${auth0Domain}/authorize`,
      tokenURL: `https://${auth0Domain}/oauth/token`,
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(',') || ['openid', 'profile', 'email'],
      state: true,
      pkce: true,
    },
    async (accessToken: string, refreshToken: string, params: any, _profile: any, done: any) => {
      try {
        // Fetch user profile from Auth0
        const response = await fetch(`https://${auth0Domain}/userinfo`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          return done(new Error(`Auth0 userinfo request failed with HTTP ${response.status}`));
        }
        const auth0Profile = await response.json();

        const user: OAuthUser = {
          id: auth0Profile?.sub !== undefined && auth0Profile?.sub !== null ? String(auth0Profile.sub) : '',
          username: auth0Profile?.nickname || auth0Profile?.email?.split('@')[0],
          displayName: auth0Profile?.name,
          email: auth0Profile?.email,
          avatarUrl: auth0Profile?.picture,
          provider: 'auth0',
          tokens: {
            accessToken,
            refreshToken,
            expiresAt: Date.now() + ((params.expires_in || 3600) * 1000),
          },
          raw: auth0Profile,
        };
        return finalizeOAuthUser(user, config, done);
      } catch (error) {
        return done(error);
      }
    },
  );
}

/**
 * Custom OAuth Strategy (generic OAuth2)
 */
function createCustomStrategy(config: OAuthConfig): OAuth2Strategy {
  if (!config.authorizationUrl || !config.tokenUrl) {
    throw new Error('Custom OAuth provider requires authorizationUrl and tokenUrl');
  }

  return new OAuth2Strategy(
    {
      authorizationURL: config.authorizationUrl,
      tokenURL: config.tokenUrl,
      clientID: config.clientId,
      clientSecret: config.clientSecret,
      callbackURL: config.callbackUrl,
      scope: config.scope?.split(','),
      state: true,
    },
    async (accessToken: string, refreshToken: string, params: any, _profile: any, done: any) => {
      try {
        if (!config.userProfileUrl) {
          return done(new Error('Custom OAuth provider requires OAUTH_USER_PROFILE_URL to identify users safely'));
        }

        const response = await fetch(config.userProfileUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) {
          return done(new Error(`Custom OAuth userinfo request failed with HTTP ${response.status}`));
        }
        const customProfile = await response.json();
        const resolvedId = customProfile?.id ?? customProfile?.sub;

        const user: OAuthUser = {
          id: resolvedId !== undefined && resolvedId !== null ? String(resolvedId) : '',
          username: customProfile?.username || customProfile?.preferred_username || customProfile?.email?.split('@')[0],
          displayName: customProfile?.name || customProfile?.displayName,
          email: customProfile?.email,
          avatarUrl: customProfile?.picture || customProfile?.avatar,
          provider: 'custom',
          tokens: {
            accessToken,
            refreshToken,
            expiresAt: Date.now() + ((params.expires_in || 3600) * 1000),
          },
          raw: customProfile,
        };
        return finalizeOAuthUser(user, config, done);
      } catch (error) {
        return done(error);
      }
    },
  );
}

/**
 * Get provider-specific refresh token function
 */
export function getRefreshTokenFunction(provider: string): ((refreshToken: string) => Promise<any>) | undefined {
  switch (provider) {
    case 'google':
      return refreshGoogleToken;
    case 'azure':
      return refreshAzureToken;
    case 'okta':
      return refreshOktaToken;
    case 'auth0':
      return refreshAuth0Token;
    case 'custom':
      return refreshCustomToken;
    default:
      return undefined; // GitHub doesn't support refresh tokens
  }
}

/**
 * Refresh Google access token
 */
async function refreshGoogleToken(refreshToken: string): Promise<any> {
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId!,
      client_secret: clientSecret!,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to refresh Google token: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken, // Google may return new refresh token
    expiresAt: Date.now() + (data.expires_in * 1000),
    tokenType: data.token_type,
    scope: data.scope,
  };
}

/**
 * Refresh Azure AD access token
 */
async function refreshAzureToken(refreshToken: string): Promise<any> {
  const tenantId = process.env.OAUTH_AZURE_TENANT_ID?.trim();
  if (!tenantId) {
    throw new Error('OAUTH_AZURE_TENANT_ID is required for Azure token refresh');
  }
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;

  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId!,
        client_secret: clientSecret!,
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Failed to refresh Azure token: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAt: Date.now() + (data.expires_in * 1000),
    tokenType: data.token_type,
    scope: data.scope,
  };
}

/**
 * Refresh Okta access token
 */
async function refreshOktaToken(refreshToken: string): Promise<any> {
  const oktaDomain = process.env.OAUTH_OKTA_DOMAIN;
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;

  const response = await fetch(`https://${oktaDomain}/oauth2/v1/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId!,
      client_secret: clientSecret!,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to refresh Okta token: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAt: Date.now() + (data.expires_in * 1000),
    tokenType: data.token_type,
    scope: data.scope,
  };
}

/**
 * Refresh Auth0 access token
 */
async function refreshAuth0Token(refreshToken: string): Promise<any> {
  const auth0Domain = process.env.OAUTH_AUTH0_DOMAIN;
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;

  const response = await fetch(`https://${auth0Domain}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to refresh Auth0 token: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAt: Date.now() + (data.expires_in * 1000),
    tokenType: data.token_type,
    scope: data.scope,
  };
}

/**
 * Refresh custom OAuth provider access token
 */
async function refreshCustomToken(refreshToken: string): Promise<any> {
  const tokenUrl = process.env.OAUTH_TOKEN_URL;
  const clientId = process.env.OAUTH_CLIENT_ID;
  const clientSecret = process.env.OAUTH_CLIENT_SECRET;

  if (!tokenUrl) {
    throw new Error('OAUTH_TOKEN_URL is required for custom provider token refresh');
  }

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId!,
      client_secret: clientSecret!,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to refresh custom token: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || refreshToken,
    expiresAt: Date.now() + ((data.expires_in || 3600) * 1000),
    tokenType: data.token_type,
    scope: data.scope,
  };
}

