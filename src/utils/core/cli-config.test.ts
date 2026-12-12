/**
 * Tests for CLI Configuration Parser
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import {
  parseConfig,
  validateConfig,
  displayConfig,
  printUsage,
  type ServerConfig,
} from './cli-config.js';

describe('CLI Configuration Parser', () => {
  // Store original values
  const originalArgv = process.argv;
  const originalEnv = process.env;
  const originalExit = process.exit;
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;

  // Mock console methods
  let consoleOutput: string[] = [];
  let consoleErrors: string[] = [];

  beforeEach(() => {
    // Reset process.argv
    process.argv = ['node', 'script.js'];
    
    // Reset process.env - create a clean copy without test-specific vars
    process.env = { ...originalEnv };
    
    // Explicitly delete any LM/MCP related env vars to ensure clean state
    delete process.env.LM_COMPANY;
    delete process.env.LM_BEARER_TOKEN;
    delete process.env.LM_USERNAME;
    delete process.env.LM_PASSWORD;
    delete process.env.LM_JSESSIONID;
    delete process.env.LM_JSESSIONID_KEEPALIVE_MINUTES;
    delete process.env.MCP_TRANSPORT;
    delete process.env.MCP_ADDRESS;
    delete process.env.MCP_BASE_PATH;
    delete process.env.MCP_ENDPOINT_PATH;
    delete process.env.MCP_STATELESS_HTTP;
    delete process.env.MCP_DEBUG;
    delete process.env.MCP_LOG_FORMAT;
    delete process.env.MCP_LOG_LEVEL;
    delete process.env.MCP_ENABLED_TOOLS;
    delete process.env.MCP_READ_ONLY;
    delete process.env.MCP_ENABLE_EXPERIMENTAL_TOOLS;
    delete process.env.MCP_COLLAPSE_TOOLS_LEVEL_1;
    delete process.env.MCP_COLLAPSE_TOOLS_LEVEL_2;
    delete process.env.MCP_BEARER_TOKEN;
    delete process.env.MCP_ALLOW_UNAUTHENTICATED;
    delete process.env.TLS_CERT_FILE;
    delete process.env.TLS_KEY_FILE;
    delete process.env.OAUTH_PROVIDER;
    delete process.env.OAUTH_CLIENT_ID;
    delete process.env.OAUTH_CLIENT_SECRET;
    delete process.env.OAUTH_SESSION_SECRET;
    delete process.env.OAUTH_CALLBACK_URL;
    delete process.env.OAUTH_SCOPE;
    delete process.env.OAUTH_TOKEN_REFRESH_ENABLED;
    delete process.env.OAUTH_AUTHORIZATION_URL;
    delete process.env.OAUTH_TOKEN_URL;
    delete process.env.OAUTH_USER_PROFILE_URL;
    delete process.env.SESSION_SECRET;
    
    // Mock console methods
    consoleOutput = [];
    consoleErrors = [];
    console.log = jest.fn((...args: any[]) => {
      consoleOutput.push(args.join(' '));
    }) as any;
    console.error = jest.fn((...args: any[]) => {
      consoleErrors.push(args.join(' '));
    }) as any;
    
    // Mock process.exit
    process.exit = jest.fn() as any;
  });

  afterEach(() => {
    // Restore original values
    process.argv = originalArgv;
    process.env = originalEnv;
    process.exit = originalExit;
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
  });

  describe('parseConfig', () => {
    describe('Default values', () => {
      it('should return default configuration', () => {
        const config = parseConfig();
        
        expect(config.transport).toBe('stdio');
        expect(config.address).toBe('localhost:3000');
        expect(config.endpointPath).toBe('/mcp');
        expect(config.debug).toBe(false);
        expect(config.logFormat).toBe('human');
        expect(config.logLevel).toBe('info');
        expect(config.readOnly).toBe(true);
        expect(config.enableExperimentalTools).toBe(false);
        expect(config.collapseToolsLevel1).toBe(false);
        expect(config.collapseToolsLevel2).toBe(false);
        expect(config.lmUsername).toBeUndefined();
        expect(config.lmPassword).toBeUndefined();
        expect(config.lmJsessionId).toBeUndefined();
        expect(config.lmJsessionIdKeepaliveMinutes).toBe(15);
      });

      it('should have empty LM credentials by default', () => {
        const config = parseConfig();
        
        expect(config.lmCompany).toBe('');
        expect(config.lmBearerToken).toBe('');
      });

      it('should have no OAuth config by default', () => {
        const config = parseConfig();
        
        expect(config.oauth).toBeUndefined();
      });
    });

    describe('Environment variables', () => {
      it('should parse transport from env', () => {
        process.env.MCP_TRANSPORT = 'sse';
        const config = parseConfig();
        
        expect(config.transport).toBe('sse');
      });

      it('should parse address from env', () => {
        process.env.MCP_ADDRESS = '0.0.0.0:8080';
        const config = parseConfig();
        
        expect(config.address).toBe('0.0.0.0:8080');
      });

      it('should parse base path from env', () => {
        process.env.MCP_BASE_PATH = '/api';
        const config = parseConfig();
        
        expect(config.basePath).toBe('/api');
      });

      it('should parse endpoint path from env', () => {
        process.env.MCP_ENDPOINT_PATH = '/custom';
        const config = parseConfig();
        
        expect(config.endpointPath).toBe('/custom');
      });

      it('should parse TLS config from env', () => {
        process.env.MCP_TLS_CERT_FILE = '/path/to/cert.pem';
        process.env.MCP_TLS_KEY_FILE = '/path/to/key.pem';
        const config = parseConfig();
        
        expect(config.tlsCertFile).toBe('/path/to/cert.pem');
        expect(config.tlsKeyFile).toBe('/path/to/key.pem');
      });

      it('should parse debug flag from env', () => {
        process.env.MCP_DEBUG = 'true';
        const config = parseConfig();
        
        expect(config.debug).toBe(true);
      });

      it('should parse log format from env', () => {
        process.env.MCP_LOG_FORMAT = 'json';
        const config = parseConfig();
        
        expect(config.logFormat).toBe('json');
      });

      it('should parse log level from env', () => {
        process.env.MCP_LOG_LEVEL = 'debug';
        const config = parseConfig();
        
        expect(config.logLevel).toBe('debug');
      });

      it('should parse enabled tools from env', () => {
        process.env.MCP_ENABLED_TOOLS = 'list_resources,get_resource,list_alerts';
        const config = parseConfig();

        expect(config.enabledTools).toEqual(['list_resources', 'get_resource', 'list_alerts']);
      });

      it('should parse read-only flag from env', () => {
        process.env.MCP_READ_ONLY = 'false';
        const config = parseConfig();
        
        expect(config.readOnly).toBe(false);
      });

      it('should parse enable-experimental-tools flag from env', () => {
        process.env.MCP_ENABLE_EXPERIMENTAL_TOOLS = 'true';
        const config = parseConfig();

        expect(config.enableExperimentalTools).toBe(true);
      });

      it('should parse experimental log search credentials from env', () => {
        process.env.LM_USERNAME = 'local-user';
        process.env.LM_PASSWORD = 'local-password';
        process.env.LM_JSESSIONID = 'session-abc-123';
        process.env.LM_JSESSIONID_KEEPALIVE_MINUTES = '10';
        const config = parseConfig();

        expect(config.lmUsername).toBe('local-user');
        expect(config.lmPassword).toBe('local-password');
        expect(config.lmJsessionId).toBe('session-abc-123');
        expect(config.lmJsessionIdKeepaliveMinutes).toBe(10);
        // Providing experimental auth alone must NOT auto-enable experimental tools
        expect(config.enableExperimentalTools).toBe(false);
      });

      it('should allow disabling JSESSIONID keepalive via env=0', () => {
        process.env.LM_JSESSIONID_KEEPALIVE_MINUTES = '0';
        const config = parseConfig();

        expect(config.lmJsessionIdKeepaliveMinutes).toBe(0);
      });

      it('should parse collapse-tools-level-1 flag from env', () => {
        process.env.MCP_COLLAPSE_TOOLS_LEVEL_1 = 'true';
        const config = parseConfig();

        expect(config.collapseToolsLevel1).toBe(true);
      });

      it('should parse collapse-tools-level-2 flag from env', () => {
        process.env.MCP_COLLAPSE_TOOLS_LEVEL_2 = 'true';
        const config = parseConfig();

        expect(config.collapseToolsLevel2).toBe(true);
      });

      it('should default collapse-tools levels to false', () => {
        const config = parseConfig();

        expect(config.collapseToolsLevel1).toBe(false);
        expect(config.collapseToolsLevel2).toBe(false);
      });

      it('should parse LM credentials from env', () => {
        process.env.LM_COMPANY = 'mycompany';
        process.env.LM_BEARER_TOKEN = 'my-token-123';
        const config = parseConfig();
        
        expect(config.lmCompany).toBe('mycompany');
        expect(config.lmBearerToken).toBe('my-token-123');
      });

      it('should parse MCP bearer token from env', () => {
        process.env.MCP_BEARER_TOKEN = 'mcp-token-456';
        const config = parseConfig();
        
        expect(config.mcpBearerToken).toBe('mcp-token-456');
      });

      it('should default allowUnauthenticated to false', () => {
        const config = parseConfig();

        expect(config.allowUnauthenticated).toBe(false);
      });

      it('should parse allowUnauthenticated from env', () => {
        process.env.MCP_ALLOW_UNAUTHENTICATED = 'true';
        const config = parseConfig();

        expect(config.allowUnauthenticated).toBe(true);
      });
    });

    describe('CLI flags', () => {
      it('should parse transport from CLI short flag', () => {
        process.argv = ['node', 'script.js', '-t', 'streamable-http'];
        const config = parseConfig();
        
        expect(config.transport).toBe('streamable-http');
      });

      it('should parse transport from CLI long flag', () => {
        process.argv = ['node', 'script.js', '--transport', 'sse'];
        const config = parseConfig();
        
        expect(config.transport).toBe('sse');
      });

      it('should parse address from CLI', () => {
        process.argv = ['node', 'script.js', '--address', '192.168.1.1:9000'];
        const config = parseConfig();
        
        expect(config.address).toBe('192.168.1.1:9000');
      });

      it('should parse base path from CLI', () => {
        process.argv = ['node', 'script.js', '--base-path', '/v1'];
        const config = parseConfig();
        
        expect(config.basePath).toBe('/v1');
      });

      it('should parse endpoint path from CLI', () => {
        process.argv = ['node', 'script.js', '--endpoint-path', '/api/mcp'];
        const config = parseConfig();
        
        expect(config.endpointPath).toBe('/api/mcp');
      });

      it('should parse TLS config from CLI', () => {
        process.argv = ['node', 'script.js', '--server.tls-cert-file', '/cert.pem', '--server.tls-key-file', '/key.pem'];
        const config = parseConfig();
        
        expect(config.tlsCertFile).toBe('/cert.pem');
        expect(config.tlsKeyFile).toBe('/key.pem');
      });

      it('should parse debug flag from CLI', () => {
        process.argv = ['node', 'script.js', '--debug'];
        const config = parseConfig();
        
        expect(config.debug).toBe(true);
      });

      it('should parse log format from CLI', () => {
        process.argv = ['node', 'script.js', '--log-format', 'json'];
        const config = parseConfig();
        
        expect(config.logFormat).toBe('json');
      });

      it('should parse log level from CLI', () => {
        process.argv = ['node', 'script.js', '--log-level', 'warn'];
        const config = parseConfig();
        
        expect(config.logLevel).toBe('warn');
      });

      it('should parse enabled tools from CLI', () => {
        process.argv = ['node', 'script.js', '--enabled-tools', 'tool1,tool2'];
        const config = parseConfig();
        
        expect(config.enabledTools).toEqual(['tool1', 'tool2']);
      });

      it('should parse read-only flag from CLI', () => {
        process.argv = ['node', 'script.js', '--read-only'];
        const config = parseConfig();
        
        expect(config.readOnly).toBe(true);
      });

      it('should parse enable-experimental-tools flag from CLI', () => {
        process.argv = ['node', 'script.js', '--enable-experimental-tools'];
        const config = parseConfig();

        expect(config.enableExperimentalTools).toBe(true);
      });

      it('should parse experimental log search credentials from CLI', () => {
        process.argv = [
          'node', 'script.js',
          '--lm-username', 'cli-user',
          '--lm-password', 'cli-pass',
          '--lm-jsessionid', 'cli-session',
          '--lm-jsessionid-keepalive-minutes', '20',
        ];
        const config = parseConfig();

        expect(config.lmUsername).toBe('cli-user');
        expect(config.lmPassword).toBe('cli-pass');
        expect(config.lmJsessionId).toBe('cli-session');
        expect(config.lmJsessionIdKeepaliveMinutes).toBe(20);
      });

      it('should parse collapse-tools-level-1 flag from CLI', () => {
        process.argv = ['node', 'script.js', '--collapse-tools-level-1'];
        const config = parseConfig();

        expect(config.collapseToolsLevel1).toBe(true);
      });

      it('should parse collapse-tools-level-2 flag from CLI', () => {
        process.argv = ['node', 'script.js', '--collapse-tools-level-1', '--collapse-tools-level-2'];
        const config = parseConfig();

        expect(config.collapseToolsLevel1).toBe(true);
        expect(config.collapseToolsLevel2).toBe(true);
      });

      it('should parse LM credentials from CLI', () => {
        process.argv = ['node', 'script.js', '--lm-company', 'testco', '--lm-bearer-token', 'test-token'];
        const config = parseConfig();
        
        expect(config.lmCompany).toBe('testco');
        expect(config.lmBearerToken).toBe('test-token');
      });

      it('should parse MCP bearer token from CLI', () => {
        process.argv = ['node', 'script.js', '--mcp-bearer-token', 'mcp-test-token'];
        const config = parseConfig();
        
        expect(config.mcpBearerToken).toBe('mcp-test-token');
      });

      it('should parse allowUnauthenticated from CLI flag', () => {
        process.argv = ['node', 'script.js', '--allow-unauthenticated'];
        const config = parseConfig();

        expect(config.allowUnauthenticated).toBe(true);
      });

      it('should default statelessHttp to true and support CLI/env opt-out with env precedence', () => {
        expect(parseConfig().statelessHttp).toBe(true);

        process.argv = ['node', 'script.js', '--stateful-http'];
        expect(parseConfig().statelessHttp).toBe(false);

        process.env.MCP_STATELESS_HTTP = 'true';
        expect(parseConfig().statelessHttp).toBe(true);

        process.argv = ['node', 'script.js', '--stateless-http'];
        process.env.MCP_STATELESS_HTTP = 'false';
        expect(parseConfig().statelessHttp).toBe(false);
      });
    });

    describe('Precedence: Environment over CLI', () => {
      it('should prefer env var over CLI flag for transport', () => {
        process.env.MCP_TRANSPORT = 'sse';
        process.argv = ['node', 'script.js', '-t', 'streamable-http'];
        const config = parseConfig();
        
        expect(config.transport).toBe('sse');
      });

      it('should prefer env var over CLI flag for address', () => {
        process.env.MCP_ADDRESS = 'env-host:5000';
        process.argv = ['node', 'script.js', '--address', 'cli-host:6000'];
        const config = parseConfig();
        
        expect(config.address).toBe('env-host:5000');
      });

      it('should prefer env var over CLI flag for LM credentials', () => {
        process.env.LM_COMPANY = 'env-company';
        process.env.LM_BEARER_TOKEN = 'env-token';
        process.env.LM_USERNAME = 'env-user';
        process.env.LM_PASSWORD = 'env-pass';
        process.env.LM_JSESSIONID = 'env-session';
        process.env.MCP_ENABLE_EXPERIMENTAL_TOOLS = 'false';
        process.argv = [
          'node', 'script.js',
          '--lm-company', 'cli-company',
          '--lm-bearer-token', 'cli-token',
          '--lm-username', 'cli-user',
          '--lm-password', 'cli-pass',
          '--lm-jsessionid', 'cli-session',
          '--enable-experimental-tools',
        ];
        const config = parseConfig();
        
        expect(config.lmCompany).toBe('env-company');
        expect(config.lmBearerToken).toBe('env-token');
        expect(config.lmUsername).toBe('env-user');
        expect(config.lmPassword).toBe('env-pass');
        expect(config.lmJsessionId).toBe('env-session');
        expect(config.enableExperimentalTools).toBe(false);
      });

      it('should prefer env var over CLI flag for log format', () => {
        process.env.MCP_LOG_FORMAT = 'json';
        process.argv = ['node', 'script.js', '--log-format', 'human'];
        const config = parseConfig();
        
        expect(config.logFormat).toBe('json');
      });
    });

    describe('OAuth configuration', () => {
      it('should parse OAuth config when all required fields present', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        
        const config = parseConfig();
        
        expect(config.oauth).toBeDefined();
        expect(config.oauth?.provider).toBe('github');
        expect(config.oauth?.clientId).toBe('client-123');
        expect(config.oauth?.clientSecret).toBe('secret-456');
        expect(config.oauth?.sessionSecret).toBe('session-789');
      });

      it('should not parse OAuth config when provider missing', () => {
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        
        const config = parseConfig();
        
        expect(config.oauth).toBeUndefined();
      });

      it('should not parse OAuth config when client ID missing', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        
        const config = parseConfig();
        
        expect(config.oauth).toBeUndefined();
      });

      it('should not parse OAuth config when client secret missing', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        
        const config = parseConfig();
        
        expect(config.oauth).toBeUndefined();
      });

      it('should generate default callback URL', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        
        const config = parseConfig();
        
        expect(config.oauth?.callbackUrl).toBe('http://localhost:3000/auth/callback');
      });

      it('should use custom callback URL from env', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.OAUTH_CALLBACK_URL = 'https://example.com/callback';
        
        const config = parseConfig();
        
        expect(config.oauth?.callbackUrl).toBe('https://example.com/callback');
      });

      it('should parse OAuth scope', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.OAUTH_SCOPE = 'user:email,repo';
        
        const config = parseConfig();
        
        expect(config.oauth?.scope).toBe('user:email,repo');
      });

      it('should default token refresh to enabled', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        
        const config = parseConfig();
        
        expect(config.oauth?.tokenRefreshEnabled).toBe(true);
      });

      it('should allow disabling token refresh', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.OAUTH_TOKEN_REFRESH = 'false';
        
        const config = parseConfig();
        
        expect(config.oauth?.tokenRefreshEnabled).toBe(false);
      });

      it('should parse token refresh buffer', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.OAUTH_TOKEN_REFRESH_BUFFER = '10';
        
        const config = parseConfig();
        
        expect(config.oauth?.tokenRefreshBuffer).toBe(10);
      });

      it('should default token refresh buffer to 5 minutes', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        
        const config = parseConfig();
        
        expect(config.oauth?.tokenRefreshBuffer).toBe(5);
      });

      it('should parse custom provider endpoints', () => {
        process.env.OAUTH_PROVIDER = 'custom';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.OAUTH_AUTHORIZATION_URL = 'https://auth.example.com/oauth/authorize';
        process.env.OAUTH_TOKEN_URL = 'https://auth.example.com/oauth/token';
        process.env.OAUTH_USER_PROFILE_URL = 'https://auth.example.com/oauth/userinfo';
        
        const config = parseConfig();
        
        expect(config.oauth?.authorizationUrl).toBe('https://auth.example.com/oauth/authorize');
        expect(config.oauth?.tokenUrl).toBe('https://auth.example.com/oauth/token');
        expect(config.oauth?.userProfileUrl).toBe('https://auth.example.com/oauth/userinfo');
      });

      it('should not set custom endpoints for non-custom providers', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        
        const config = parseConfig();
        
        expect(config.oauth?.authorizationUrl).toBeUndefined();
        expect(config.oauth?.tokenUrl).toBeUndefined();
        expect(config.oauth?.userProfileUrl).toBeUndefined();
      });

      it('should use SESSION_SECRET as fallback for session secret', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.SESSION_SECRET = 'fallback-session';
        
        const config = parseConfig();
        
        expect(config.oauth?.sessionSecret).toBe('fallback-session');
      });

      it('should use address to generate callback URL', () => {
        process.env.OAUTH_PROVIDER = 'github';
        process.env.OAUTH_CLIENT_ID = 'client-123';
        process.env.OAUTH_CLIENT_SECRET = 'secret-456';
        process.env.OAUTH_SESSION_SECRET = 'session-789';
        process.env.MCP_ADDRESS = '192.168.1.100:8080';
        
        const config = parseConfig();
        
        expect(config.oauth?.callbackUrl).toBe('http://192.168.1.100:8080/auth/callback');
      });
    });

    describe('Help flag', () => {
      it('should exit when --help flag is present', () => {
        process.argv = ['node', 'script.js', '--help'];
        
        parseConfig();
        
        expect(process.exit).toHaveBeenCalledWith(0);
      });

      it('should exit when -h flag is present', () => {
        process.argv = ['node', 'script.js', '-h'];
        
        parseConfig();
        
        expect(process.exit).toHaveBeenCalledWith(0);
      });
    });
  });

  describe('validateConfig', () => {
    let config: ServerConfig;

    beforeEach(() => {
      config = {
        transport: 'stdio',
        address: 'localhost:3000',
        endpointPath: '/mcp',
        debug: false,
        logFormat: 'human',
        logLevel: 'info',
        readOnly: true,
        enableExperimentalTools: false,
        collapseToolsLevel1: false,
        collapseToolsLevel2: false,
        lmCompany: 'testcompany',
        lmBearerToken: 'test-token',
        lmJsessionIdKeepaliveMinutes: 15,
        allowUnauthenticated: false,
      };
    });

    it('should pass validation with valid config', () => {
      expect(() => validateConfig(config)).not.toThrow();
    });

    it('should pass validation when both collapse levels are enabled', () => {
      config.collapseToolsLevel1 = true;
      config.collapseToolsLevel2 = true;

      expect(() => validateConfig(config)).not.toThrow();
      expect(process.exit).not.toHaveBeenCalled();
    });

    it('should fail validation when level 2 is enabled without level 1', () => {
      config.collapseToolsLevel1 = false;
      config.collapseToolsLevel2 = true;

      validateConfig(config);

      expect(process.exit).toHaveBeenCalledWith(1);
      expect(
        consoleErrors.some(e => e.includes('--collapse-tools-level-2 requires --collapse-tools-level-1')),
      ).toBe(true);
    });

    it('should fail validation when LM_USERNAME is provided without LM_PASSWORD', () => {
      config.lmUsername = 'local-user';

      validateConfig(config);

      expect(process.exit).toHaveBeenCalledWith(1);
      expect(
        consoleErrors.some(e => e.includes('Both LM_USERNAME (--lm-username) and LM_PASSWORD (--lm-password) must be provided together')),
      ).toBe(true);
    });

    it('should fail validation when LM_PASSWORD is provided without LM_USERNAME', () => {
      config.lmPassword = 'local-password';

      validateConfig(config);

      expect(process.exit).toHaveBeenCalledWith(1);
      expect(
        consoleErrors.some(e => e.includes('Both LM_USERNAME (--lm-username) and LM_PASSWORD (--lm-password) must be provided together')),
      ).toBe(true);
    });

    it('should refuse to start when experimental tools are enabled without experimental auth', () => {
      config.enableExperimentalTools = true;
      config.lmJsessionId = undefined;
      config.lmUsername = undefined;
      config.lmPassword = undefined;

      validateConfig(config);

      expect(process.exit).toHaveBeenCalledWith(1);
      expect(
        consoleErrors.some(e => e.includes('refusing to start with experimental tools enabled without experimental authentication')),
      ).toBe(true);
    });

    it('should pass validation when experimental tools are enabled with JSESSIONID or username+password', () => {
      config.enableExperimentalTools = true;
      config.lmJsessionId = 'session-123';
      validateConfig(config);
      expect(process.exit).not.toHaveBeenCalled();

      config.lmJsessionId = undefined;
      config.lmUsername = 'local-user';
      config.lmPassword = 'local-password';
      validateConfig(config);
      expect(process.exit).not.toHaveBeenCalled();
    });

    it('should fail validation when LM_JSESSIONID_KEEPALIVE_MINUTES is negative or NaN', () => {
      config.lmJsessionIdKeepaliveMinutes = -5;
      validateConfig(config);
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(
        consoleErrors.some(e => e.includes('Invalid LM_JSESSIONID_KEEPALIVE_MINUTES')),
      ).toBe(true);
    });

    it('should fail validation when LM_COMPANY is not a valid subdomain label', () => {
      config.lmCompany = 'evil.example.com/path';

      validateConfig(config);

      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('Invalid LM_COMPANY subdomain'))).toBe(true);
    });

    it('should fail validation when LM company is missing', () => {
      config.lmCompany = '';
      
      validateConfig(config);
      
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('LogicMonitor credentials are required'))).toBe(true);
    });

    it('should fail validation when LM bearer token is missing', () => {
      config.lmBearerToken = '';
      
      validateConfig(config);
      
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('LogicMonitor credentials are required'))).toBe(true);
    });

    it('should fail validation with invalid transport', () => {
      config.transport = 'invalid' as any;
      
      validateConfig(config);
      
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('Invalid transport'))).toBe(true);
    });

    it('should fail validation with invalid log format', () => {
      config.logFormat = 'invalid' as any;
      
      validateConfig(config);
      
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('Invalid log format'))).toBe(true);
    });

    it('should fail validation with invalid log level', () => {
      config.logLevel = 'invalid' as any;
      
      validateConfig(config);
      
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(consoleErrors.some(e => e.includes('Invalid log level'))).toBe(true);
    });

    it('should validate all transport types', () => {
      // Opt in to unauthenticated so the network-auth gate doesn't interfere here.
      config.allowUnauthenticated = true;
      ['stdio', 'sse', 'streamable-http'].forEach(transport => {
        config.transport = transport as any;
        expect(() => validateConfig(config)).not.toThrow();
      });
    });

    describe('network transport authentication gate', () => {
      it('should fail closed for sse without auth or opt-in', () => {
        config.transport = 'sse';

        validateConfig(config);

        expect(process.exit).toHaveBeenCalledWith(1);
        expect(consoleErrors.some(e => e.includes('without authentication'))).toBe(true);
        expect(consoleErrors.some(e => e.includes('MCP_ALLOW_UNAUTHENTICATED=true'))).toBe(true);
      });

      it('should fail closed for streamable-http without auth or opt-in', () => {
        config.transport = 'streamable-http';

        validateConfig(config);

        expect(process.exit).toHaveBeenCalledWith(1);
      });

      it('should allow stdio without auth or opt-in', () => {
        config.transport = 'stdio';

        validateConfig(config);

        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should allow a network transport with a static bearer token', () => {
        config.transport = 'sse';
        config.mcpBearerToken = 'secret';

        validateConfig(config);

        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should allow a network transport with OAuth configured (strong session secret + allowlist)', () => {
        config.transport = 'streamable-http';
        config.oauth = {
          provider: 'github',
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'http://localhost:3000/auth/callback',
          sessionSecret: 'a-very-strong-session-secret-with-at-least-32-chars',
          allowedDomains: ['example.com'],
          tokenRefreshEnabled: true,
        };

        validateConfig(config);

        expect(process.exit).not.toHaveBeenCalled();
      });

      it('should fail closed when OAUTH_SESSION_SECRET is missing or shorter than 32 chars', () => {
        config.transport = 'streamable-http';
        config.oauth = {
          provider: 'okta',
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'http://localhost:3000/auth/callback',
          sessionSecret: 'too-short',
          tokenRefreshEnabled: true,
        };

        validateConfig(config);

        expect(process.exit).toHaveBeenCalledWith(1);
        expect(consoleErrors.some(e => e.includes('OAUTH_SESSION_SECRET'))).toBe(true);
      });

      it('should fail closed for public OAuth providers (github/google) without an identity allowlist', () => {
        config.transport = 'streamable-http';
        config.oauth = {
          provider: 'github',
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'http://localhost:3000/auth/callback',
          sessionSecret: 'a-very-strong-session-secret-with-at-least-32-chars',
          tokenRefreshEnabled: true,
        };

        validateConfig(config);

        expect(process.exit).toHaveBeenCalledWith(1);
        expect(consoleErrors.some(e => e.includes('without an identity allowlist'))).toBe(true);
      });

      it('should fail closed for Azure OAuth when OAUTH_AZURE_TENANT_ID is not set', () => {
        delete process.env.OAUTH_AZURE_TENANT_ID;
        config.transport = 'streamable-http';
        config.oauth = {
          provider: 'azure',
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'http://localhost:3000/auth/callback',
          sessionSecret: 'a-very-strong-session-secret-with-at-least-32-chars',
          tokenRefreshEnabled: true,
        };

        validateConfig(config);

        expect(process.exit).toHaveBeenCalledWith(1);
        expect(consoleErrors.some(e => e.includes('OAUTH_AZURE_TENANT_ID is required'))).toBe(true);
      });

      it('should allow a network transport with explicit unauthenticated opt-in', () => {
        config.transport = 'sse';
        config.allowUnauthenticated = true;

        validateConfig(config);

        expect(process.exit).not.toHaveBeenCalled();
      });
    });

    it('should validate all log formats', () => {
      ['json', 'human'].forEach(format => {
        config.logFormat = format as any;
        expect(() => validateConfig(config)).not.toThrow();
      });
    });

    it('should validate all log levels', () => {
      ['debug', 'info', 'warn', 'error'].forEach(level => {
        config.logLevel = level as any;
        expect(() => validateConfig(config)).not.toThrow();
      });
    });
  });

  describe('displayConfig', () => {
    let config: ServerConfig;

    beforeEach(() => {
      config = {
        transport: 'stdio',
        address: 'localhost:3000',
        endpointPath: '/mcp',
        debug: false,
        logFormat: 'human',
        logLevel: 'info',
        readOnly: true,
        enableExperimentalTools: false,
        collapseToolsLevel1: false,
        collapseToolsLevel2: false,
        lmCompany: 'testcompany',
        lmBearerToken: 'test-token',
        lmJsessionIdKeepaliveMinutes: 15,
        allowUnauthenticated: false,
      };
    });

    it('should display config in human format', () => {
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('LogicMonitor MCP Server'))).toBe(true);
      expect(consoleOutput.some(o => o.includes('Transport: stdio'))).toBe(true);
      expect(consoleOutput.some(o => o.includes('LM Account: testcompany'))).toBe(true);
    });

    it('should display config in JSON format', () => {
      config.logFormat = 'json';
      
      displayConfig(config);
      
      const jsonOutput = consoleOutput.find(o => o.startsWith('{'));
      expect(jsonOutput).toBeDefined();
      
      const parsed = JSON.parse(jsonOutput!);
      expect(parsed.transport).toBe('stdio');
      expect(parsed.logLevel).toBe('info');
    });

    it('should show address for non-stdio transports', () => {
      config.transport = 'sse';
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Address: localhost:3000'))).toBe(true);
    });

    it('should show endpoint for non-stdio transports', () => {
      config.transport = 'streamable-http';
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Endpoint: /mcp'))).toBe(true);
    });

    it('should show base path when configured', () => {
      config.transport = 'sse';
      config.basePath = '/api';
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Base Path: /api'))).toBe(true);
    });

    it('should show debug status', () => {
      config.debug = true;
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Debug: enabled'))).toBe(true);
    });

    it('should show read-only mode', () => {
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Mode: read-only'))).toBe(true);
    });

    it('should show read-write mode', () => {
      config.readOnly = false;
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Mode: read-write'))).toBe(true);
    });

    it('should show experimental tools status and never leak portal secrets', () => {
      config.enableExperimentalTools = true;
      config.lmUsername = 'local-user';
      config.lmPassword = 'super-secret-password-value';
      config.lmJsessionId = 'super-secret-jsessionid-value';

      displayConfig(config);

      const output = consoleOutput.join('\n');
      expect(output).toContain('Experimental Tools: enabled');
      expect(output).not.toContain('super-secret-password-value');
      expect(output).not.toContain('super-secret-jsessionid-value');
    });

    it('should show collapse tools level 1 status', () => {
      config.collapseToolsLevel1 = true;

      displayConfig(config);

      expect(consoleOutput.some(o => o.includes('Collapse Tools: level 1'))).toBe(true);
    });

    it('should show collapse tools level 2 status', () => {
      config.collapseToolsLevel1 = true;
      config.collapseToolsLevel2 = true;

      displayConfig(config);

      expect(consoleOutput.some(o => o.includes('Collapse Tools: level 1 + level 2'))).toBe(true);
    });

    it('should show enabled tools when configured', () => {
      config.enabledTools = ['tool1', 'tool2', 'tool3'];
      
      displayConfig(config);
      
      expect(consoleOutput.some(o => o.includes('Enabled Tools: tool1, tool2, tool3'))).toBe(true);
    });

    it('should use emojis in human format', () => {
      config.logFormat = 'human';
      
      displayConfig(config);
      
      const hasEmoji = consoleOutput.some(o => /[\u{1F300}-\u{1F9FF}]/u.test(o));
      expect(hasEmoji).toBe(true);
    });

    it('should not use emojis in JSON format', () => {
      config.logFormat = 'json';
      
      displayConfig(config);
      
      const hasEmoji = consoleOutput.some(o => /[\u{1F300}-\u{1F9FF}]/u.test(o));
      expect(hasEmoji).toBe(false);
    });
  });

  describe('printUsage', () => {
    it('should print usage information', () => {
      printUsage();
      
      expect(consoleOutput.length).toBeGreaterThan(0);
      expect(consoleOutput.join('\n')).toContain('LogicMonitor MCP Server - Usage');
    });

    it('should include transport options', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('TRANSPORT OPTIONS');
      expect(output).toContain('--transport');
    });

    it('should include TLS configuration', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('TLS CONFIGURATION');
      expect(output).toContain('--server.tls-cert-file');
    });

    it('should include debug and logging options', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('DEBUG AND LOGGING');
      expect(output).toContain('--debug');
      expect(output).toContain('--log-format');
    });

    it('should include tool configuration', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('TOOL CONFIGURATION');
      expect(output).toContain('--enabled-tools');
      expect(output).toContain('--read-only');
      expect(output).toContain('--enable-experimental-tools');
      expect(output).toContain('MCP_ENABLE_EXPERIMENTAL_TOOLS');
      expect(output).toContain('--collapse-tools-level-1');
      expect(output).toContain('--collapse-tools-level-2');
    });

    it('should include LogicMonitor API options', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('LOGICMONITOR API');
      expect(output).toContain('--lm-company');
      expect(output).toContain('--lm-bearer-token');
      expect(output).toContain('--lm-jsessionid');
      expect(output).toContain('--lm-jsessionid-keepalive-minutes');
      expect(output).toContain('--lm-username');
      expect(output).toContain('--lm-password');
      expect(output).toContain('ONLY FOR EXPERIMENTAL LOG SEARCH');
    });

    it('should include examples', () => {
      printUsage();
      
      const output = consoleOutput.join('\n');
      expect(output).toContain('EXAMPLES');
      expect(output).toContain('npm start');
    });
  });
});

