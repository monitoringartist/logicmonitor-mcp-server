/**
 * Tests for sanitizeForLogging function
 * Ensures sensitive data is properly redacted from logs
 */

import { describe, it, expect } from '@jest/globals';
import {
  sanitizeForLogging,
  sanitizeBodyForLogging,
  sanitizeUrlForLogging,
  fingerprintId,
} from './logger.js';

describe('sanitizeForLogging', () => {
  describe('Primitive values', () => {
    it('should return null and undefined as-is', () => {
      expect(sanitizeForLogging(null)).toBe(null);
      expect(sanitizeForLogging(undefined)).toBe(undefined);
    });

    it('should return numbers and booleans as-is', () => {
      expect(sanitizeForLogging(42)).toBe(42);
      expect(sanitizeForLogging(true)).toBe(true);
      expect(sanitizeForLogging(false)).toBe(false);
    });

    it('should return short strings as-is', () => {
      expect(sanitizeForLogging('hello')).toBe('hello');
      expect(sanitizeForLogging('test message')).toBe('test message');
    });

    it('should redact long alphanumeric strings that look like tokens without leaking prefix chars', () => {
      const longToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0';
      const result = sanitizeForLogging(longToken);
      expect(result).toBe('[REDACTED]');
      expect(result).not.toContain('eyJh');
    });

    it('should not redact long strings with spaces', () => {
      const message = 'This is a long message with spaces that should not be redacted';
      expect(sanitizeForLogging(message)).toBe(message);
    });
  });

  describe('OAuth and authentication fields', () => {
    it('should redact access_token field', () => {
      const data = {
        access_token: 'super-secret-token-123456',
        username: 'john',
      };
      const result = sanitizeForLogging(data);
      expect(result.access_token).toBe('[REDACTED]');
      expect(result.username).toBe('john');
    });

    it('should redact refresh_token field', () => {
      const data = {
        refresh_token: 'refresh-secret-token-123456',
        userId: 42,
      };
      const result = sanitizeForLogging(data);
      expect(result.refresh_token).toBe('[REDACTED]');
      expect(result.userId).toBe(42);
    });

    it('should redact bearer_token field', () => {
      const data = {
        bearerToken: 'bearer-secret-token-123456',
      };
      const result = sanitizeForLogging(data);
      expect(result.bearerToken).toBe('[REDACTED]');
    });

    it('should redact OAuth state parameter', () => {
      const data = {
        state: 'oauth-state-123456',
        redirect_uri: 'https://example.com/callback',
      };
      const result = sanitizeForLogging(data);
      expect(result.state).toBe('[REDACTED]');
      expect(result.redirect_uri).toBe('https://example.com/callback');
    });

    it('should redact authorization code', () => {
      const data = {
        code: 'auth-code-123456',
      };
      const result = sanitizeForLogging(data);
      expect(result.code).toBe('[REDACTED]');
    });

    it('should redact code_verifier and code_challenge', () => {
      const data = {
        code_verifier: 'verifier-123456',
        code_challenge: 'challenge-123456',
      };
      const result = sanitizeForLogging(data);
      expect(result.code_verifier).toBe('[REDACTED]');
      expect(result.code_challenge).toBe('[REDACTED]');
    });
  });

  describe('Secrets and credentials', () => {
    it('should redact password field', () => {
      const data = {
        password: 'my-secret-password',
        email: 'user@example.com',
      };
      const result = sanitizeForLogging(data);
      expect(result.password).toBe('[REDACTED]');
      expect(result.email).toBe('user@example.com');
    });

    it('should redact secret fields', () => {
      const data = {
        client_secret: 'client-secret-123',
        clientSecret: 'another-secret-456',
      };
      const result = sanitizeForLogging(data);
      expect(result.client_secret).toBe('[REDACTED]');
      expect(result.clientSecret).toBe('[REDACTED]');
    });

    it('should redact API keys and secrets', () => {
      const data = {
        api_key: 'api-key-123456',
        apiSecret: 'api-secret-789',
        accessKey: 'aws-access-key',
        secretKey: 'azure-secret-key',
      };
      const result = sanitizeForLogging(data);
      expect(result.api_key).toBe('[REDACTED]');
      expect(result.apiSecret).toBe('[REDACTED]');
      expect(result.accessKey).toBe('[REDACTED]');
      expect(result.secretKey).toBe('[REDACTED]');
    });

    it('should redact private and public keys', () => {
      const data = {
        private_key: '-----BEGIN PRIVATE KEY-----',
        publicKey: '-----BEGIN PUBLIC KEY-----',
      };
      const result = sanitizeForLogging(data);
      expect(result.private_key).toBe('[REDACTED]');
      expect(result.publicKey).toBe('[REDACTED]');
    });

    it('should redact LogicMonitor *.pass property objects', () => {
      const data = { name: 'snmp.auth.pass', value: 'super-secret-snmp-password' };
      const result = sanitizeForLogging(data);
      expect(result.name).toBe('snmp.auth.pass');
      expect(result.value).toBe('[REDACTED]');
    });
  });

  describe('Field name variations', () => {
    it('should redact fields with underscores', () => {
      const data = {
        access_token: 'token1',
        refresh_token: 'token2',
      };
      const result = sanitizeForLogging(data);
      expect(result.access_token).toBe('[REDACTED]');
      expect(result.refresh_token).toBe('[REDACTED]');
    });

    it('should redact fields in camelCase', () => {
      const data = {
        accessToken: 'token1',
        refreshToken: 'token2',
        bearerToken: 'token3',
      };
      const result = sanitizeForLogging(data);
      expect(result.accessToken).toBe('[REDACTED]');
      expect(result.refreshToken).toBe('[REDACTED]');
      expect(result.bearerToken).toBe('[REDACTED]');
    });

    it('should redact fields with hyphens', () => {
      const data = {
        'access-token': 'token1',
        'api-key': 'key123',
      };
      const result = sanitizeForLogging(data);
      expect(result['access-token']).toBe('[REDACTED]');
      expect(result['api-key']).toBe('[REDACTED]');
    });
  });

  describe('Nested objects', () => {
    it('should recursively sanitize nested objects', () => {
      const data = {
        user: {
          username: 'john',
          password: 'secret123',
        },
        response: {
          access_token: 'access-123',
          refresh_token: 'refresh-456',
        },
      };
      const result = sanitizeForLogging(data);
      expect(result.user.username).toBe('john');
      expect(result.user.password).toBe('[REDACTED]');
      expect(result.response.access_token).toBe('[REDACTED]');
      expect(result.response.refresh_token).toBe('[REDACTED]');
    });

    it('should handle deeply nested objects', () => {
      const data = {
        level1: {
          level2: {
            level3: {
              secret: 'deep-secret',
              message: 'not secret',
            },
          },
        },
      };
      const result = sanitizeForLogging(data);
      expect(result.level1.level2.level3.secret).toBe('[REDACTED]');
      expect(result.level1.level2.level3.message).toBe('not secret');
    });
  });

  describe('Arrays', () => {
    it('should sanitize objects within arrays', () => {
      const data = [
        { username: 'user1', password: 'pass1' },
        { username: 'user2', token: 'token2' },
      ];
      const result = sanitizeForLogging(data);
      expect(result[0].username).toBe('user1');
      expect(result[0].password).toBe('[REDACTED]');
      expect(result[1].username).toBe('user2');
      expect(result[1].token).toBe('[REDACTED]');
    });

    it('should handle arrays of primitives', () => {
      const data = [1, 2, 'hello', true];
      const result = sanitizeForLogging(data);
      expect(result).toEqual([1, 2, 'hello', true]);
    });

    it('should handle nested arrays', () => {
      const data = {
        users: [
          { name: 'user1', settings: { password: 'pass1' } },
          { name: 'user2', settings: { apiKey: 'key2' } },
        ],
      };
      const result = sanitizeForLogging(data);
      expect(result.users[0].name).toBe('user1');
      expect(result.users[0].settings.password).toBe('[REDACTED]');
      expect(result.users[1].name).toBe('user2');
      expect(result.users[1].settings.apiKey).toBe('[REDACTED]');
    });
  });

  describe('Edge cases', () => {
    it('should handle empty strings in sensitive fields', () => {
      const data = {
        password: '',
      };
      const result = sanitizeForLogging(data);
      expect(result.password).toBe('[REDACTED]');
    });

    it('should handle short values in sensitive fields', () => {
      const data = {
        token: 'abc',
      };
      const result = sanitizeForLogging(data);
      expect(result.token).toBe('[REDACTED]');
    });

    it('should handle null values in sensitive fields', () => {
      const data = {
        password: null,
        token: undefined,
      };
      const result = sanitizeForLogging(data);
      expect(result.password).toBe(null);
      expect(result.token).toBe(undefined);
    });

    it('should handle non-string values in sensitive fields', () => {
      const data = {
        token: 123456,
        secret: true,
      };
      const result = sanitizeForLogging(data);
      expect(result.token).toBe('[REDACTED]');
      expect(result.secret).toBe('[REDACTED]');
    });

    it('should handle objects with no sensitive data', () => {
      const data = {
        username: 'john',
        email: 'john@example.com',
        age: 30,
      };
      const result = sanitizeForLogging(data);
      expect(result).toEqual(data);
    });
  });

  describe('Real-world scenarios & helpers', () => {
    it('should sanitize OAuth callback data', () => {
      const data = {
        code: 'authorization-code-123456',
        state: 'oauth-state-789',
        redirect_uri: 'https://example.com/callback',
      };
      const result = sanitizeForLogging(data);
      expect(result.code).toBe('[REDACTED]');
      expect(result.state).toBe('[REDACTED]');
      expect(result.redirect_uri).toBe('https://example.com/callback');
    });

    it('should sanitize token exchange data', () => {
      const data = {
        grant_type: 'authorization_code',
        code: 'auth-code-123',
        client_id: 'client-123',
        client_secret: 'secret-456',
        redirect_uri: 'https://example.com/callback',
      };
      const result = sanitizeForLogging(data);
      expect(result.grant_type).toBe('authorization_code');
      expect(result.code).toBe('[REDACTED]');
      expect(result.client_id).toBe('[REDACTED]');
      expect(result.client_secret).toBe('[REDACTED]');
      expect(result.redirect_uri).toBe('https://example.com/callback');
    });

    it('should sanitize token refresh response', () => {
      const data = {
        access_token: 'new-access-token-123',
        refresh_token: 'new-refresh-token-456',
        tokenType: 'Bearer',
        expires_in: 3600,
        scope: 'read write',
      };
      const result = sanitizeForLogging(data);
      expect(result.access_token).toBe('[REDACTED]');
      expect(result.refresh_token).toBe('[REDACTED]');
      expect(result.tokenType).toBe('[REDACTED]');
      expect(result.expires_in).toBe(3600);
      expect(result.scope).toBe('read write');
    });

    it('should redact live session IDs and transaction IDs', () => {
      const data = {
        sessionId: 'session-123',
        transactionId: 'tx-secret-456',
        user: {
          username: 'john',
          email: 'john@example.com',
        },
        sessionData: {
          accessToken: 'access-token-123',
          refreshToken: 'refresh-token-456',
          expiresAt: 1234567890,
        },
      };
      const result = sanitizeForLogging(data);
      expect(result.sessionId).toBe('[REDACTED]');
      expect(result.transactionId).toBe('[REDACTED]');
      expect(result.user.username).toBe('john');
      expect(result.user.email).toBe('john@example.com');
      expect(result.sessionData.accessToken).toBe('[REDACTED]');
      expect(result.sessionData.refreshToken).toBe('[REDACTED]');
      expect(result.sessionData.expiresAt).toBe(1234567890);
    });

    it('sanitizes oversized bodies BEFORE truncation so secrets are never leaked', () => {
      const payload = {
        password: 'UltraSecretPassword999',
        secretKey: 'AzureSecretValue888',
        padding: 'x'.repeat(700),
      };
      const sanitized = sanitizeBodyForLogging(payload, 200);
      expect(typeof sanitized).toBe('string');
      expect(sanitized as string).not.toContain('UltraSecretPassword999');
      expect(sanitized as string).not.toContain('AzureSecretValue888');
      expect(sanitized as string).toContain('[REDACTED]');
    });

    it('sanitizes sensitive query params in URLs and fingerprints session IDs without exposing raw values', () => {
      const cleaned = sanitizeUrlForLogging('https://acme.logicmonitor.com/santaba/rest/test?token=secret123&size=10');
      expect(cleaned).not.toContain('secret123');
      expect(cleaned).toContain('size=10');

      const fp = fingerprintId('raw-session-secret-value');
      expect(fp).toMatch(/^id#[0-9a-f]{8}$/);
      expect(fp).not.toContain('raw-session');
      expect(fingerprintId(undefined)).toBeUndefined();
    });
  });
});

