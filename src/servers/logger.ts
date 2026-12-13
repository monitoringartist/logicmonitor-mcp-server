/**
 * HTTP Transport Structured Logger & Log Sanitizer
 */

import crypto from 'crypto';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'json' | 'human';
export type LoggerFn = (level: LogLevel, message: string, data?: any, requestId?: string) => void;

interface LogEntry {
  timestamp: string;
  level: string;
  message: string;
  data?: any;
  requestId?: string;
}

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const SENSITIVE_FIELDS = [
  // OAuth and authentication
  'state', 'code', 'code_verifier', 'code_challenge',
  'authorization', 'auth',
  // Tokens
  'access_token', 'accesstoken', 'refresh_token', 'refreshtoken',
  'bearer_token', 'bearertoken', 'id_token', 'idtoken',
  'token', 'jwt',
  // Secrets and keys
  'password', 'passwd', 'pwd', 'passphrase',
  'secret', 'client_secret', 'clientsecret', 'session_secret', 'sessionsecret',
  'secret_key', 'secretkey', 'access_key', 'accesskey',
  'api_key', 'apikey', 'api_secret', 'apisecret',
  'private_key', 'privatekey', 'public_key', 'publickey',
  // Credentials
  'credential', 'credentials',
  'client_id', 'clientid',
  // Sessions, cookies, and CSRF/transaction tokens
  'cookie', 'csrf', 'nonce', 'jsessionid',
  'session_id', 'sessionid', 'mcp_session_id', 'mcpsessionid',
  'transaction_id', 'transactionid',
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower.endsWith('.pass') || lower.endsWith('_pass')) {
    return true;
  }
  const normalizedKey = lower.replace(/[_-]/g, '');
  return SENSITIVE_FIELDS.some(field =>
    normalizedKey.includes(field.replace(/[_-]/g, '')),
  );
}

/**
 * Returns a short, non-reversible SHA-256 fingerprint for correlating live
 * session or transaction identifiers in logs without exposing raw values.
 */
export function fingerprintId(id: string | undefined): string | undefined {
  if (!id) {
    return undefined;
  }
  const digest = crypto.createHash('sha256').update(id).digest('hex').slice(0, 8);
  return `id#${digest}`;
}

/**
 * Redacts sensitive query parameters from a URL before logging.
 */
export function sanitizeUrlForLogging(rawUrl: string | URL): string {
  try {
    const parsed = rawUrl instanceof URL ? new URL(rawUrl.toString()) : new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (isSensitiveKey(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return '[INVALID_URL]';
  }
}

/**
 * Sanitizes an object/payload first (while keys are still structured) and then
 * truncates oversized serialized JSON so debug logs never bypass key redaction.
 */
export function sanitizeBodyForLogging(body: unknown, maxChars: number = 500): unknown {
  if (body === undefined || body === null) {
    return body;
  }
  const sanitized = sanitizeForLogging(body);
  try {
    const serialized = JSON.stringify(sanitized);
    if (serialized && serialized.length > maxChars) {
      return `${serialized.substring(0, maxChars)}... (truncated)`;
    }
  } catch {
    return '[UNSERIALIZABLE_BODY]';
  }
  return sanitized;
}

/**
 * Recursively redacts sensitive fields (tokens, secrets, credentials, session IDs)
 * from objects and arrays before logging without leaking prefix characters.
 */
export function sanitizeForLogging(data: any): any {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data !== 'object') {
    if (typeof data === 'string' && data.length > 32 && /^[A-Za-z0-9_+=/.-]+$/.test(data)) {
      return '[REDACTED]';
    }
    return data;
  }

  if (Array.isArray(data)) {
    return data.map(item => sanitizeForLogging(item));
  }

  const sanitized: Record<string, any> = {};
  // Detect LogicMonitor property objects like { name: 'snmp.pass', value: 'secret' }
  const lmPropName = typeof data.name === 'string' ? data.name : undefined;
  const redactLmPropValue = Boolean(lmPropName && isSensitiveKey(lmPropName));

  for (const [key, value] of Object.entries(data)) {
    const isSensitive = isSensitiveKey(key) || (redactLmPropValue && key === 'value');

    if (isSensitive) {
      if (value !== null && value !== undefined) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = value;
      }
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeForLogging(value);
    } else {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

/**
 * Escapes HTML special characters to prevent XSS in rendered status pages.
 */
export function escapeHtml(unsafe: string): string {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Creates a structured logger that sanitizes logged payloads.
 */
export function createHttpLogger(logLevel: LogLevel, logFormat: LogFormat): LoggerFn {
  return (level: LogLevel, message: string, data?: any, requestId?: string) => {
    if (LOG_LEVELS[level] < LOG_LEVELS[logLevel]) {
      return;
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level: level.toUpperCase(),
      message,
      ...(data && { data: sanitizeForLogging(data) }),
      ...(requestId && { requestId }),
    };

    if (logFormat === 'json') {
      console.log(JSON.stringify(entry));
      return;
    }

    const emoji = {
      debug: '🔍',
      info: 'ℹ️',
      warn: '⚠️',
      error: '❌',
    }[level];

    const colorCode = {
      debug: '\x1b[36m',
      info: '\x1b[32m',
      warn: '\x1b[33m',
      error: '\x1b[31m',
    }[level];

    const reset = '\x1b[0m';
    let output = `${colorCode}${emoji} [${entry.timestamp}] ${level.toUpperCase()}${reset}: ${message}`;

    if (requestId) {
      output += ` ${colorCode}[${requestId}]${reset}`;
    }

    if (data) {
      output += `\n${JSON.stringify(sanitizeForLogging(data), null, 2)}`;
    }

    console.log(output);
  };
}
