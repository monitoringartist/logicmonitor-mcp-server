# LogicMonitor MCP Server

Model Context Protocol (MCP) server for LogicMonitor - enables AI assistants to interact with your LogicMonitor.

[![CI](https://github.com/monitoringartist/logicmonitor-mcp-server/workflows/CI/badge.svg)](https://github.com/monitoringartist/logicmonitor-mcp-server/actions)
[![Release](https://github.com/monitoringartist/logicmonitor-mcp-server/workflows/Release/badge.svg)](https://github.com/monitoringartist/logicmonitor-mcp-server/releases)
[![npm version](https://badge.fury.io/js/logicmonitor-mcp-server.svg)](https://www.npmjs.com/package/logicmonitor-mcp-server)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-blue)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/node-%3E%3D22.12-green)](https://nodejs.org/)

> [!IMPORTANT]
> 
> 🛠️ **Managed & Supported by [Monitoring Artist](https://www.monitoringartist.com)**
>
> This MCP server is an independent, community-driven innovation by Monitoring Artist.
>
> **Official Support Disclaimer:** This project is not an official LogicMonitor product and is not covered by LogicMonitor’s standard support tiers.
> 
> **Need Enterprise-Grade Reliability?** > Monitoring Artist provides professional implementation, custom feature development, and dedicated support for this integration. [Partner with us for expert solutions](https://www.monitoringartist.com).

## Features

- **411 MCP Tools** for comprehensive LogicMonitor operations (219 read-only, 192 write) — **100% LogicMonitor OpenAPI v3 coverage** (`PUT` endpoints are intentionally omitted where `PATCH` is available to minimize the number of MCP tools)
- **Optional Experimental Tools** (disabled by default): Opt-in unofficial API v4 log tools (`exp_search_logs` and `exp_translate_log_query`) with dedicated portal session auth and automatic idle keepalive. When enabled, any `exp_<name>` tool automatically disables the matching non-`exp_` standard tool (e.g., `exp_search_logs` disables `search_logs`) and logs this at startup
- **Unified Server**: Single server implementation supporting all transport modes (STDIO, SSE, Streamable HTTP) on MCP TypeScript SDK v2 (supports protocol `2026-07-28` and `2025-*` clients)
- **Multiple Transport Modes**: STDIO for local use, SSE/HTTP (stateless by default) for remote access
- **Flexible Authentication**: No auth (dev), bearer token, or OAuth/OIDC
- **CSRF Protection**: Automatic CSRF protection for session-based authentication
- **Read-Only Mode**: Safe monitoring without modification capabilities (enabled by default)
- **Strict `fields` Validation**: Field selectors on canonical list/get tools are validated against the LogicMonitor OpenAPI v3 spec (Swagger v3 also supported), so a typo'd field name returns a clear error with suggestions instead of being silently dropped
- **Flexible Configuration**: CLI flags, environment variables, or `.env` file
- **Debug Logging**: JSON or human-readable formats with detailed request/response logging
- **Tool Filtering**: Enable specific tools or disable search functionality
- **Rate Limiting**: Automatic retry with exponential backoff
- **Batch Operations**: Process multiple resources efficiently
- **Smart Batching**: Adaptive concurrency that automatically adjusts to API rate limits
- **TLS/HTTPS Support**: Optional TLS for secure remote access

## Images

### Cursor Prompt - Resource Check Demo

*High‑level demonstration of using the LogicMonitor MCP server in Cursor, showing how to execute a
LogicMonitor resource check using an MCP prompt with the argument "www.google.com" (a resource in LogicMonitor).
The agent has knowledge about available MCP tools and uses them in a self‑correcting way:*

![Cursor Prompt Resource Check](doc/cursor-prompt-resource-check.gif)

### Cursor Tools

*Screenshot showing the available LogicMonitor MCP tools within Cursor:*

![Cursor Tools](doc/cursor-tools.png)

### Grafana Assistant Tools

*Screenshot showing the available LogicMonitor MCP tools within Grafana Assistant:*

![Grafana Assistant Tools](doc/grafana-assistant-tools.png)

### VS Code Tools

*Screenshot showing the available LogicMonitor MCP tools within Visual Studio Code:*

![VS Code Tools](doc/vscode-tools.png)

## Installation Options

### Local LogicMonitor MCP server

Run LogicMonitor MCP Server locally with STDIO transport for Claude Desktop:

[![Install with Docker in VS Code](https://img.shields.io/badge/VS%20Code-Install%20with%20Docker-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=company.logicmonitor.com&inputs=%5B%7B%22id%22%3A%22lm_company%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20company%2Faccount%20name%20(subdomain)%22%2C%22password%22%3Afalse%7D%2C%7B%22id%22%3A%22lm_bearer_token%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20API%20Bearer%20Token%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22command%22%3A%22docker%22%2C%22args%22%3A%5B%22run%22%2C%22-i%22%2C%22--rm%22%2C%22-e%22%2C%22LM_COMPANY%22%2C%22-e%22%2C%22LM_BEARER_TOKEN%22%2C%22ghcr.io%2Fmonitoringartist%2Flogicmonitor-mcp-server%22%5D%2C%22env%22%3A%7B%22LM_COMPANY%22%3A%22%24%7Binput%3Alm_company%7D%22%2C%22LM_BEARER_TOKEN%22%3A%22%24%7Binput%3Alm_bearer_token%7D%22%7D%7D)
[![Install with npx in VS Code](https://img.shields.io/badge/VS%20Code-Install%20with%20npx-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=company.logicmonitor.com&inputs=%5B%7B%22id%22%3A%22lm_company%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20company%2Faccount%20name%20(subdomain)%22%2C%22password%22%3Afalse%7D%2C%7B%22id%22%3A%22lm_bearer_token%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20API%20Bearer%20Token%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22logicmonitor-mcp-server%22%5D%2C%22env%22%3A%7B%22LM_COMPANY%22%3A%22%24%7Binput%3Alm_company%7D%22%2C%22LM_BEARER_TOKEN%22%3A%22%24%7Binput%3Alm_bearer_token%7D%22%7D%7D)
[![Install with Docker in WSL in VS Code](https://img.shields.io/badge/VS%20Code-Install%20with%20Docker%20in%20WSL-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=company.logicmonitor.com&inputs=%5B%7B%22id%22%3A%22lm_company%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20company%2Faccount%20name%20(subdomain)%22%2C%22password%22%3Afalse%7D%2C%7B%22id%22%3A%22lm_bearer_token%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20API%20Bearer%20Token%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22command%22%3A%22wsl.exe%22%2C%22args%22%3A%5B%22docker%22%2C%22run%22%2C%22-i%22%2C%22--rm%22%2C%22-e%22%2C%22LM_COMPANY%22%2C%22-e%22%2C%22LM_BEARER_TOKEN%22%2C%22ghcr.io%2Fmonitoringartist%2Flogicmonitor-mcp-server%22%5D%2C%22env%22%3A%7B%22LM_COMPANY%22%3A%22%24%7Binput%3Alm_company%7D%22%2C%22LM_BEARER_TOKEN%22%3A%22%24%7Binput%3Alm_bearer_token%7D%22%2C%22WSLENV%22%3A%22LM_COMPANY%3ALM_BEARER_TOKEN%22%7D%7D)
[![Install with npx in WSL in VS Code](https://img.shields.io/badge/VS%20Code-Install%20with%20npx%20in%20WSL-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=company.logicmonitor.com&inputs=%5B%7B%22id%22%3A%22lm_company%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20company%2Faccount%20name%20(subdomain)%22%2C%22password%22%3Afalse%7D%2C%7B%22id%22%3A%22lm_bearer_token%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22LogicMonitor%20API%20Bearer%20Token%22%2C%22password%22%3Atrue%7D%5D&config=%7B%22command%22%3A%22wsl.exe%22%2C%22args%22%3A%5B%22npx%22%2C%22-y%22%2C%22logicmonitor-mcp-server%22%5D%2C%22env%22%3A%7B%22LM_COMPANY%22%3A%22%24%7Binput%3Alm_company%7D%22%2C%22LM_BEARER_TOKEN%22%3A%22%24%7Binput%3Alm_bearer_token%7D%22%2C%22WSLENV%22%3A%22LM_COMPANY%3ALM_BEARER_TOKEN%22%7D%7D)
[![Install with Docker in Cursor](https://img.shields.io/badge/Cursor-Install%20with%20Docker-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=company.logicmonitor.com&config=eyJlbnYiOnsiTE1fQ09NUEFOWSI6InlvdXItbG0tY29tcGFueSIsIkxNX0JFQVJFUl9UT0tFTiI6InlvdXItbG0tYmVhcmVyLXRva2VuIn0sImNvbW1hbmQiOiJkb2NrZXIgcnVuIC1pIC0tcm0gLWUgTE1fQ09NUEFOWSAtZSBMTV9CRUFSRVJfVE9LRU4gZ2hjci5pby9tb25pdG9yaW5nYXJ0aXN0L2xvZ2ljbW9uaXRvci1tY3Atc2VydmVyIn0%3D)
[![Install with npx in Cursor](https://img.shields.io/badge/Cursor-Install%20with%20npx-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=company.logicmonitor.com&config=eyJlbnYiOnsiTE1fQ09NUEFOWSI6InlvdXItbG0tY29tcGFueSIsIkxNX0JFQVJFUl9UT0tFTiI6InlvdXItbG0tYmVhcmVyLXRva2VuIn0sImNvbW1hbmQiOiJucHggLXkgbG9naWNtb25pdG9yLW1jcC1zZXJ2ZXIifQ%3D%3D)
[![Install with Docker in WSL in Cursor](https://img.shields.io/badge/Cursor-Install%20with%20Docker%20in%20WSL-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=company.logicmonitor.com&config=eyJlbnYiOnsiTE1fQ09NUEFOWSI6InlvdXItbG0tY29tcGFueSIsIkxNX0JFQVJFUl9UT0tFTiI6InlvdXItbG0tYmVhcmVyLXRva2VuIiwiV1NMRU5WIjoiTE1fQ09NUEFOWTpMTV9CRUFSRVJfVE9LRU4ifSwiY29tbWFuZCI6IndzbC5leGUgZG9ja2VyIHJ1biAtaSAtLXJtIC1lIExNX0NPTVBBTlkgLWUgTE1fQkVBUkVSX1RPS0VOIGdoY3IuaW8vbW9uaXRvcmluZ2FydGlzdC9sb2dpY21vbml0b3ItbWNwLXNlcnZlciJ9)
[![Install with npx in WSL in Cursor](https://img.shields.io/badge/Cursor-Install%20with%20npx%20in%20WSL-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=company.logicmonitor.com&config=eyJlbnYiOnsiTE1fQ09NUEFOWSI6InlvdXItbG0tY29tcGFueSIsIkxNX0JFQVJFUl9UT0tFTiI6InlvdXItbG0tYmVhcmVyLXRva2VuIiwiV1NMRU5WIjoiTE1fQ09NUEFOWTpMTV9CRUFSRVJfVE9LRU4ifSwiY29tbWFuZCI6IndzbC5leGUgbnB4IC15IGxvZ2ljbW9uaXRvci1tY3Atc2VydmVyIn0%3D)
[![npm](https://img.shields.io/npm/v/logicmonitor-mcp-server?logo=npm)](https://www.npmjs.com/package/logicmonitor-mcp-server)
[![Claude Desktop](https://img.shields.io/badge/Claude-Desktop-8A6FFF)](https://claude.ai/download)

```bash
# Quick start with npx (no installation needed)
npx logicmonitor-mcp-server

# Or install globally
npm install -g logicmonitor-mcp-server
logicmonitor-mcp-server
```

**Add to Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "logicmonitor": {
      "command": "npx",
      "args": ["-y", "logicmonitor-mcp-server"],
      "env": {
        "LM_COMPANY": "mycompany",
        "LM_BEARER_TOKEN": "your-bearer-token-here"
      },
      "type": "stdio"
    }
  }
}
```

**Best for**: Personal use, Claude Desktop integration, local development


### Example Remote LogicMonitor MCP server

Run LogicMonitor MCP Server remotely with SSE or HTTP transport for web-based access:

[![Install as remote MCP in VS Code](https://img.shields.io/badge/VS%20Code-Install%20as%20remote%20MCP-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=company.logicmonitor.com&config=%7B%22url%22%3A%22http%3A%2F%2Flocalhost%3A3000%2Fmcp%22%2C%22transport%22%3A%22http%22%7D)


```bash
# Quick start with Docker
docker run -d -p 3000:3000 \
  -e LM_COMPANY=mycompany \
  -e LM_BEARER_TOKEN=your-token \
  -e MCP_TRANSPORT=streamable-http \
  -e OAUTH_PROVIDER=none \
  monitoringartist/logicmonitor-mcp-server

# Available container images

| Registry | Pull command | Notes |
| --- | --- | --- |
| GitHub Container Registry | `docker pull ghcr.io/monitoringartist/logicmonitor-mcp-server:<tag>` | Tags include `latest`, `vX.Y.Z`, `X.Y`, and `X`. |
| Docker Hub | `docker pull monitoringartist/logicmonitor-mcp-server:<tag>` | Mirrors the same tags as GHCR. |

# Or use Docker Compose for production
curl -o docker-compose.yml https://raw.githubusercontent.com/monitoringartist/logicmonitor-mcp-server/main/docker-compose.yml
cp env.example .env  # Configure your credentials
docker-compose up -d logicmonitor-mcp-http
```

**Best for**: Web applications, remote access, multiple users, enterprise deployments, where admin controls access.

## Quick Start

### Prerequisites

- Node.js >= 22.12 (or Docker)
- LogicMonitor account with API access
- LogicMonitor API Bearer Token

### Installation

#### Option A: Node.js

```bash
# Clone the repository
git clone https://github.com/monitoringartist/logicmonitor-mcp-server.git
cd logicmonitor-mcp-server

# Install dependencies
npm install

# Build the project
npm run build
```

#### Option B: Docker

```bash
# Clone the repository
git clone https://github.com/monitoringartist/logicmonitor-mcp-server.git
cd logicmonitor-mcp-server

# Build Docker image
docker build -t logicmonitor-mcp-server .

# Or use Docker Compose
cp env.example .env
# Edit .env with your credentials
docker-compose up -d logicmonitor-mcp-http
```

### Configuration

Choose one of three methods to configure (listed in order of precedence):

#### Option 1: Environment Variables (Recommended)

```bash
export LM_COMPANY=mycompany
export LM_BEARER_TOKEN=your-bearer-token-here
npm start
```

#### Option 2: `.env` File

```bash
# Copy the example file
cp env.example .env

# Edit .env with your credentials
nano .env

# Run the server
npm start
```

#### Option 3: CLI Flags

```bash
npm start -- --lm-company mycompany --lm-bearer-token "your-token"
```

## CLI Reference

### Transport Options

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `-t, --transport <type>` | `MCP_TRANSPORT` | `stdio` | Transport type: `stdio`, `sse`, or `streamable-http` |
| `--address <host:port>` | `MCP_ADDRESS` | `localhost:3000` | Server address for SSE/HTTP transports |
| `--base-path <path>` | `MCP_BASE_PATH` | - | Base path for the server |
| `--endpoint-path <path>` | `MCP_ENDPOINT_PATH` | `/mcp` | Endpoint path for streamable-http |
| `--stateless-http` / `--stateful-http` | `MCP_STATELESS_HTTP` | `true` | Stateless Streamable HTTP mode (default: `true`; set `MCP_STATELESS_HTTP=false` or `--stateful-http` for stateful `Mcp-Session-Id` sessions) |
| - | `EXPRESS_TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Express `trust proxy` setting for reverse-proxy deployments (set `false` or `0` to disable, or a hop count like `1`) |

### TLS Configuration (streamable-http transport only)

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `--server.tls-cert-file <path>` | `MCP_TLS_CERT_FILE` | - | Path to TLS certificate file for HTTPS. Server uses HTTPS if both cert and key are configured |
| `--server.tls-key-file <path>` | `MCP_TLS_KEY_FILE` | - | Path to TLS private key file for HTTPS. Both cert and key required for HTTPS |

**Note:** By default (when TLS is not configured), the server listens on HTTP protocol. When both certificate and key files are provided, the server automatically switches to HTTPS protocol only.

### Debug and Logging

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `--debug` | `MCP_DEBUG=true` | `false` | Enable debug mode with detailed logging |
| `--log-format <format>` | `MCP_LOG_FORMAT` | `human` | Log format: `json` or `human` |
| `--log-level <level>` | `MCP_LOG_LEVEL` | `info` | Log level: `debug`, `info`, `warn`, or `error` |

### Tool Configuration

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `--enabled-tools <list>` | `MCP_ENABLED_TOOLS` | all | Comma-separated list of enabled tools. Supports the `@readonly` preset to expand to all read-only tools (e.g. `@readonly,execute_diagnosticsource` with `MCP_READ_ONLY=false`) |
| `--read-only` | `MCP_READ_ONLY` | `true` | Enable only read-only tools (safer). Set `MCP_READ_ONLY=false` to enable write operations |
| `--enable-experimental-tools` | `MCP_ENABLE_EXPERIMENTAL_TOOLS` | `false` | Enable experimental MCP tools (`exp_search_logs`, `exp_translate_log_query`). Experimental tools rely on unofficial/internal LogicMonitor APIs that are **not officially supported by LogicMonitor** and may change or stop working at any time. Requires experimental portal auth (`LM_JSESSIONID` or `LM_USERNAME` + `LM_PASSWORD`); the server refuses to start if enabled without it. When an `exp_<name>` tool is enabled, its matching non-`exp_` standard tool (e.g., `search_logs`) is automatically disabled and logged at startup |
| `--collapse-tools-level-1` | `MCP_COLLAPSE_TOOLS_LEVEL_1` | `false` | Collapse per-verb CRUD tools (`list_`/`get_`/`create_`/`update_`/`delete_`/`import_`) into single `manage_<resource>` tools that take an `operation` parameter. Reduces the advertised tool count so large tool sets are easier for AI agents. Honors read-only mode (write operations are rejected at call time) |
| `--collapse-tools-level-2` | `MCP_COLLAPSE_TOOLS_LEVEL_2` | `false` | Additionally fold leaf tools (sub-collection reads, data/graph/history endpoints, and actions such as `acknowledge_*`, `preview_*`, `export_*`, `restart_*`, `trigger_*`, and `*_action`) into the matching parent `manage_<resource>` tool as extra operations, reducing the tool count further. Requires `--collapse-tools-level-1` |

#### Tool Count Reduction

Collapsing reduces the number of advertised tools, which makes large tool sets easier for AI agents to select from. Current counts:

| Mode | Base | Level 1 | Level 2 |
|------|-----:|--------:|--------:|
| Full (read-write) | 411 | 186 | 110 |
| Read-only | 219 | 160 | 98 |
| Full + Experimental (`exp_*`) | 412 | 187 | 111 |
| Read-only + Experimental (`exp_*`) | 220 | 161 | 99 |

> Level 2 is additive on top of level 1 and requires it to be enabled. No tool functionality is lost when collapsing: the original operations remain available through the consolidated `manage_<resource>` tools via the `operation` parameter.

### LogicMonitor API (Required)

| Flag | Environment Variable | Description |
|------|---------------------|-------------|
| `--lm-company <name>` | `LM_COMPANY` | Your LogicMonitor company/account name (subdomain). Example: if your portal is `mycompany.logicmonitor.com`, use `mycompany` |
| `--lm-bearer-token <token>` | `LM_BEARER_TOKEN` | LogicMonitor API Bearer Token. Generate at: Settings > Users & Roles > API Tokens |

### Experimental Log Tools Authentication (Optional — Required Only for Experimental Log Search & Translation)

> [!WARNING]
> **Experimental Feature Disclaimer:** Experimental MCP tools use unofficial/internal LogicMonitor APIs (such as REST API v4, `X-Version: 4`) that are **not officially supported by LogicMonitor**. They may change at any time or stop working in future LogicMonitor releases. Experimental tools are disabled by default and must be explicitly opted into with `--enable-experimental-tools` or `MCP_ENABLE_EXPERIMENTAL_TOOLS=true`.

LogicMonitor's internal API v4 rejects `Authorization: Bearer` tokens (`LM_BEARER_TOKEN`) and requires a Tomcat portal session (`JSESSIONID` + dynamically fetched `X-CSRF-Token`). The options below are **required when enabling the experimental log tools (`exp_search_logs`, `exp_translate_log_query`)** (the server refuses to start if experimental tools are enabled without them) — configure **either** `LM_JSESSIONID` **or** local `LM_USERNAME` + `LM_PASSWORD`:

| Flag | Environment Variable | Description |
|------|---------------------|-------------|
| `--lm-jsessionid <id>` | `LM_JSESSIONID` | Authenticated LogicMonitor portal `JSESSIONID` cookie value (scoped to `/santaba`). **Required only for experimental log tools** — use this for SSO/SAML or 2FA/MFA accounts, or to reuse an active browser session |
| `--lm-jsessionid-keepalive-minutes <minutes>` | `LM_JSESSIONID_KEEPALIVE_MINUTES` | Idle keepalive interval in minutes for `LM_JSESSIONID` (default: `15`; set `0` to disable). Only active when experimental tools and `LM_JSESSIONID` are configured. If `JSESSIONID` was not used within this window, the server sends a lightweight authenticated ping (`GET /santaba/rest/functions/dummy` + `GET /santaba/rest/device/devices?size=1`, without `Authorization`) to reset Tomcat's inactivity timeout; skipped automatically when `exp_search_logs` or `exp_translate_log_query` was used recently |
| `--lm-username <username>` | `LM_USERNAME` | Local LogicMonitor portal username (non-SSO, non-2FA accounts only). **Required only for experimental log tools** when `LM_JSESSIONID` is not set (must be paired with `LM_PASSWORD`) |
| `--lm-password <password>` | `LM_PASSWORD` | Local LogicMonitor portal password (non-SSO, non-2FA accounts only). **Required only for experimental log tools** when `LM_JSESSIONID` is not set (must be paired with `LM_USERNAME`) |

If both `LM_JSESSIONID` and `LM_USERNAME`/`LM_PASSWORD` are configured, `LM_JSESSIONID` is used first and local sign-in acts as an automatic fallback if the session expires. For `LM_JSESSIONID` sessions, idle keepalive runs automatically every 15 minutes (configurable via `LM_JSESSIONID_KEEPALIVE_MINUTES`, or `0` to disable) and stops automatically if the portal session expires due to a platform upgrade or absolute session cap. For local sign-in sessions, the server automatically re-authenticates on HTTP 401.

**References:**
- [LogicMonitor REST API v4 Authentication & Log Query Guide](https://gist.github.com/jangaraj/97ba05fce246071cf0e1da4576f325ba)
- [LogicMonitor API v4 English Natural-Language Log Query (`Log Copilot`)](https://gist.github.com/jangaraj/7c8ffd7026552e1ab0e1f822931aaf9a)
- [LogicMonitor Query Language (LQL) Overview](https://www.logicmonitor.com/support/query-language-overview)

### MCP Server Authentication (Optional - for SSE/HTTP transports only)

| Flag | Environment Variable | Default | Description |
|------|---------------------|---------|-------------|
| `--mcp-bearer-token <token>` | `MCP_BEARER_TOKEN` | - | Static bearer token for authenticating clients connecting to the MCP server. Used as an alternative or supplement to OAuth for remote access via SSE/HTTP transports. Not required for STDIO transport. |
| - | `OAUTH_PROVIDER` | `none` | OAuth provider type: `none` (disabled), `github`, `google`, `azure`, `okta`, `auth0`, or `custom`. Set to `none` or leave unset to disable OAuth authentication. |

**Note:** This is for authenticating **to** the MCP server, not for LogicMonitor API access.

**Authentication Modes:**
- **No Authentication** (default): If neither `MCP_BEARER_TOKEN` nor OAuth is configured (`OAUTH_PROVIDER=none`), unauthenticated access is allowed. Suitable for development/testing only.
- **Bearer Token**: Simple static token authentication - set `MCP_BEARER_TOKEN`
- **OAuth/OIDC**: Enterprise authentication - configure `OAUTH_PROVIDER` and related settings (see [env.example](env.example))
- **Both**: Both authentication methods can work simultaneously

## Usage Examples

### Claude Desktop (STDIO - Recommended)

Add to your Claude Desktop configuration (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "logicmonitor": {
      "command": "node",
      "args": [
        "/path/to/logicmonitor-mcp-server/build/servers/index.js"
      ],
      "env": {
        "LM_COMPANY": "mycompany",
        "LM_BEARER_TOKEN": "your-bearer-token",
        "MCP_TRANSPORT": "stdio"
      }
    }
  }
}
```

**Note:** The `MCP_TRANSPORT=stdio` is optional as it's the default, but included for clarity.

### SSE Transport (Remote Access)

```bash
# Start SSE server with debug logging
npm start -- --transport sse --address localhost:3000 --debug

# Or using environment variables
export MCP_TRANSPORT=sse
export MCP_ADDRESS=localhost:3000
export MCP_DEBUG=true
npm start

# Or use the convenience script
npm run start:sse
```

**Note:** For SSE/HTTP transports, authentication is optional but recommended:
- **Development/Testing**: No authentication required (default with `OAUTH_PROVIDER=none`)
- **Production**: Configure `MCP_BEARER_TOKEN` or OAuth (see Authentication Modes below)

**Health Check Endpoints:** When using SSE or streamable HTTP transports, health check endpoints are available:

#### Simple Health Check (`/healthz`)
```bash
# Quick health check
curl http://localhost:3000/healthz
# Response: 200 OK with body "ok"
```

#### Detailed Health Check (`/health`)
```bash
# Detailed health information
curl http://localhost:3000/health
```

Response includes:
```json
{
  "status": "healthy",
  "version": "1.0.0",
  "uptime": 3600.5,
  "memory": {
    "rss": 52428800,
    "heapTotal": 20971520,
    "heapUsed": 15728640,
    "external": 1048576,
    "arrayBuffers": 262144
  },
  "connections": {
    "mcp": 5,
    "http": 3
  },
  "timestamp": "2025-11-02T12:00:00.000Z",
  "transport": {
    "mode": "both",
    "http": true,
    "sse": true,
    "stateless": true
  }
}
```

These endpoints can be used by:
- Load balancers (use `/healthz` for simple checks)
- Monitoring systems (use `/health` for detailed metrics)
- Orchestration platforms (Docker, Kubernetes)
- CI/CD health checks
- APM and observability tools

**Note:** Health check endpoints are not available when using the STDIO transport.

### HTTPS/TLS Configuration (Secure Transport)

To enable HTTPS for the SSE or streamable HTTP transport, provide both certificate and key files:

```bash
# Using environment variables (recommended)
export MCP_TLS_CERT_FILE=/path/to/cert.pem
export MCP_TLS_KEY_FILE=/path/to/key.pem
export MCP_TRANSPORT=sse
npm start

# Using CLI flags
npm start -- --transport sse \
  --server.tls-cert-file /path/to/cert.pem \
  --server.tls-key-file /path/to/key.pem

# Access via HTTPS
curl https://localhost:3000/healthz
```

**Behavior:**
- **TLS Not Configured** (default): Server uses HTTP protocol
- **TLS Configured** (both cert and key files provided): Server uses HTTPS protocol only
- **Partial TLS Config** (only cert OR only key): Server uses HTTP protocol (both required)

**Generate Self-Signed Certificate for Testing:**

```bash
# Generate self-signed certificate (for development/testing only)
openssl req -x509 -newkey rsa:4096 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=localhost"

# Start server with TLS
npm start -- --transport sse \
  --server.tls-cert-file ./cert.pem \
  --server.tls-key-file ./key.pem
```

**Production Recommendations:**
- Use certificates from a trusted Certificate Authority (Let's Encrypt, commercial CAs)
- Consider using a reverse proxy (nginx, Caddy) for TLS termination
- Rotate certificates before expiry
- Use strong TLS protocols (TLS 1.2+)

### Read-Only Mode (Default - Safe Monitoring)

By default, the server runs in read-only mode for safety:

```bash
# Read-only mode (default)
npm start

# Explicitly enable write operations
npm start -- # with MCP_READ_ONLY=false in .env

# Or via environment
export MCP_READ_ONLY=false
npm start
```

### Custom Tool Selection

```bash
# Enable specific tools only
npm start -- --enabled-tools "list_resources,get_resource,list_alerts,get_alert"

# Enable all read-only tools PLUS specific write/action tools (e.g. DiagnosticSource execution)
export MCP_READ_ONLY=false
export MCP_ENABLED_TOOLS="@readonly,execute_diagnosticsource"
npm start
```

> **Tip:** The `@readonly` preset expands to all read-only tools (including read-only experimental tools when `--enable-experimental-tools` is enabled). Pair it with `MCP_READ_ONLY=false` whenever you want read-only monitoring plus a small set of explicitly allowed write/execution tools such as `execute_diagnosticsource` or `acknowledge_alert`. Keeping `MCP_READ_ONLY=true` always blocks write tools, even if listed in `MCP_ENABLED_TOOLS`.

### Experimental Log Tools (`exp_search_logs` & `exp_translate_log_query`)

```bash
# Option A: Using an active browser JSESSIONID (SSO/2FA or local users; idle keepalive runs every 15 min)
export LM_COMPANY=mycompany
export LM_BEARER_TOKEN=your-bearer-token
export MCP_ENABLE_EXPERIMENTAL_TOOLS=true
export LM_JSESSIONID=your-portal-jsessionid
npm start

# Option B: Using a dedicated local (non-SSO, non-2FA) LogicMonitor user
export LM_COMPANY=mycompany
export LM_BEARER_TOKEN=your-bearer-token
export MCP_ENABLE_EXPERIMENTAL_TOOLS=true
export LM_USERNAME=your-local-readonly-user
export LM_PASSWORD=your-local-password
npm start
```

### JSON Logging for Production

```bash
npm start -- --log-format json --log-level warn
```

### Complete Example

```bash
npm start -- \
  --lm-company mycompany \
  --lm-bearer-token "your-token" \
  --transport sse \
  --address 0.0.0.0:8080 \
  --read-only \
  --log-format json \
  --log-level info
```

### Transport Mode Shortcuts

The unified server supports convenient npm scripts for each transport:

```bash
# STDIO transport (default, for Claude Desktop)
npm start
npm run start:stdio

# SSE transport (for web/remote clients)
npm run start:sse

# HTTP transport (for advanced integrations)
npm run start:http
```

## Available Tools

The server provides **411 official tools** (219 read-only, 192 write) for comprehensive LogicMonitor operations (**100% LogicMonitor OpenAPI v3 coverage**), plus **2 optional experimental tools** (`exp_search_logs`, `exp_translate_log_query`) disabled by default. Where the LogicMonitor API defines both `PUT` (full replace) and `PATCH` (partial update) for the same resource, `PUT` is intentionally omitted in favor of `PATCH` to minimize the number of MCP tools. Tools are categorized by functionality and marked as **read-only** (safe) or **write** (modifies data).

Every tool declares the full set of MCP annotations: `title`, `readOnlyHint`, `destructiveHint` (deletes or overwrites existing data), `idempotentHint` (repeating the call has no further effect), and `openWorldHint` (reaches systems outside the LM portal, such as cloud provider APIs or monitored hosts). Collapsed `manage_<resource>` tools take the riskiest value of their operations.

### Resource/Device Management

**Read-Only:**
- `link_resource` - Generate direct link to device in LM UI
- `get_resource` - Get detailed device information by ID
- `list_resources` - List all monitored resources/devices with filtering (supports simple search via `query` parameter or advanced filtering via `filter` parameter)

**Write Operations:**
- `create_resource` - Add new device(s) to monitoring (supports batch)
- `delete_resource` - Remove device(s) from monitoring (supports batch)
- `update_resource` - Modify existing device(s) (supports batch)

### Resource/Device Groups

**Read-Only:**
- `get_resource_group` - Get device group details by ID
- `list_resource_group_resources` - List immediate devices under a device group
- `list_resource_groups` - List all device groups/folders

**Write Operations:**
- `create_resource_group` - Create new device group
- `delete_resource_group` - Delete device group
- `update_resource_group` - Modify device group

### Alert Management

**Read-Only:**
- `link_alert` - Generate direct link to alert in LM UI
- `get_action_chain` - Get action chain details
- `get_action_rule` - Get action rule details
- `get_action_rule_status` - Get action rule enabled/disabled status
- `get_alert` - Get detailed alert information
- `get_alert_rule` - Get alert rule details
- `list_action_chains` - List notification/escalation action chains
- `list_action_rules` - List alert action rules (route alerts to chains)
- `list_alert_rules` - List alert routing rules
- `list_alerts` - List active alerts with filtering (supports simple search via `query` parameter or advanced filtering via `filter` parameter)

**Write Operations:**
- `acknowledge_alert` - Acknowledge alert (stops escalation)
- `add_alert_note` - Add note to alert for documentation
- `create_action_chain` - Create a notification/escalation action chain
- `create_action_rule` - Create an alert action rule
- `create_alert_rule` - Create new alert routing rule
- `delete_action_chain` - Delete an action chain
- `delete_action_rule` - Delete an action rule
- `delete_alert_rule` - Delete alert rule
- `escalate_alert` - Escalate an alert to the next stage
- `set_action_rule_status` - Enable or disable an action rule
- `update_action_chain` - Modify an action chain
- `update_action_rule` - Modify an action rule
- `update_alert_rule` - Modify alert rule

### DataSources & Monitoring

**Read-Only:**
- `fetch_instances_data` - Bulk-fetch metric data for multiple instances
- `get_configsource` - Get configsource details
- `get_configsource_update_reasons` - Get ConfigSource change-reason history
- `get_datasource` - Get datasource details
- `get_datasource_overview_graph` - Get an overview graph definition
- `get_eventsource` - Get eventsource details
- `get_instance_alert_conf` - Get an instance alert setting
- `get_instance_graph_data` - Get rendered graph data for an instance
- `get_instance_graph_data_by_id` - Get graph data by instance ID + graph ID
- `get_instance_group_overview_graph_data` - Get instance group overview graph data
- `get_instance_sdt_history` - Get an instance's SDT history
- `get_logsource` - Get LogSource details
- `get_property_rule` - Get PropertySource details
- `get_resource_datasource` - Get device datasource details
- `get_resource_datasource_data` - Get aggregated datasource data across instances
- `get_resource_datasource_sdt_history` - Get a datasource's SDT history
- `get_resource_instance` - Get a specific datasource instance by ID
- `get_resource_instance_config` - Get a specific collected config (with content)
- `get_resource_instance_data` - Get time-series metrics data
- `get_resource_instance_group` - Get instance group details
- `get_resource_sdt_history` - Get a device's SDT history
- `get_resource_top_talkers_graph` - Get NetFlow top-talkers graph data
- `get_resources_delta` - Fetch device changes since a delta snapshot
- `get_resources_delta_id` - Start a device delta-tracking session
- `list_all_resource_instances` - List all datasource instances across a device
- `list_configsources` - List configuration sources
- `list_datasource_devices` - List devices a datasource is applied to
- `list_datasource_overview_graphs` - List a datasource's overview graphs
- `list_datasource_update_reasons` - List a datasource's change/audit history
- `list_datasources` - List all available datasources
- `list_eventsources` - List all eventsources
- `list_instance_alert_confs` - List a specific instance's alert settings
- `list_logsources` - List LogSources (LM Logs collection rules)
- `list_property_rules` - List PropertySources (auto property assignment rules)
- `list_resource_alert_confs` - List a device's instance alert settings
- `list_resource_alerts` - List alerts for a specific device
- `list_resource_datasources` - List datasources applied to device
- `list_resource_eventsources` - List eventsources applied to a device
- `list_resource_instance_configs` - List collected ConfigSource configs for an instance
- `list_resource_instance_groups` - List datasource instance groups
- `list_resource_instances` - List datasource instances (disks, interfaces, etc.)
- `list_resource_netflow_endpoints` - List NetFlow traffic by endpoint
- `list_resource_netflow_flows` - List NetFlow traffic flows
- `list_resource_netflow_ports` - List NetFlow traffic by port
- `list_resource_sdts` - List scheduled down times (SDTs) for a device

**Write Operations:**
- `collect_resource_instance_config` - Trigger immediate config collection for an instance
- `create_configsource` - Create a new ConfigSource
- `create_datasource` - Create a new DataSource (LogicModule)
- `create_eventsource` - Create a new EventSource
- `create_logsource` - Create a new LogSource
- `create_property_rule` - Create a new PropertySource
- `create_resource_instance` - Add a datasource instance to a device
- `create_resource_instance_group` - Create a datasource instance group
- `delete_configsource` - Delete a ConfigSource
- `delete_datasource` - Delete a DataSource
- `delete_eventsource` - Delete an EventSource
- `delete_logsource` - Delete a LogSource
- `delete_property_rule` - Delete a PropertySource
- `delete_resource_instance` - Delete a datasource instance
- `import_configsource` - Import a ConfigSource from a JSON/XML definition
- `import_datasource` - Import a DataSource from XML/JSON
- `import_eventsource` - Import an EventSource from a JSON/XML definition
- `import_logsource` - Import a LogSource from a JSON definition
- `import_property_rule` - Import a PropertySource from a JSON definition
- `schedule_resource_auto_discovery` - Trigger Active Discovery on a device
- `update_configsource` - Modify a ConfigSource
- `update_datasource` - Modify a DataSource
- `update_eventsource` - Modify an EventSource
- `update_instance_alert_conf` - Update an instance alert threshold
- `update_instance_group_alert_threshold` - Set a datapoint alert threshold on an instance group
- `update_logsource` - Modify a LogSource
- `update_property_rule` - Modify a PropertySource
- `update_resource_datasource` - Modify device datasource configuration
- `update_resource_instance` - Update a datasource instance
- `update_resource_instance_group` - Update a datasource instance group

### Dashboards & Reporting

**Read-Only:**
- `link_dashboard` - Generate direct link to dashboard in LM UI
- `get_dashboard` - Get dashboard details
- `get_dashboard_group` - Get dashboard group details
- `get_report` - Get report details
- `get_report_group` - Get report group details
- `get_report_task_result` - Get the status/output of an on-demand report run
- `get_widget` - Get widget configuration details
- `get_widget_data` - Get a widget's rendered data (optionally for a time range)
- `list_dashboard_groups` - List dashboard groups
- `list_dashboard_widgets` - List widgets belonging to a specific dashboard
- `list_dashboards` - List all dashboards
- `list_report_groups` - List report groups
- `list_reports` - List all reports
- `list_widgets` - List dashboard widgets across all dashboards

**Write Operations:**
- `clone_dashboard_group` - Clone a dashboard group (optionally recursive)
- `create_dashboard` - Create new dashboard
- `create_dashboard_group` - Create a dashboard group
- `create_report` - Create a new report
- `create_report_group` - Create report group
- `create_widget` - Add a widget to a dashboard
- `delete_dashboard` - Delete dashboard
- `delete_dashboard_group` - Delete a dashboard group
- `delete_report` - Delete a report
- `delete_report_group` - Delete report group
- `delete_widget` - Delete a widget
- `generate_report` - Run a report on demand (async; returns taskId)
- `update_dashboard` - Modify dashboard
- `update_dashboard_group` - Update a dashboard group
- `update_default_dashboard` - Set the default dashboard preference
- `update_report` - Modify a report
- `update_report_group` - Modify report group
- `update_widget` - Modify a widget

### Collectors & Infrastructure

**Read-Only:**
- `calculate_collector_sizing` - Calculate collector sizing recommendations
- `get_collector` - Get collector details
- `get_collector_agent_log_level` - Get a collector component's log level
- `get_collector_download_token` - Get a short-lived download token for a collector installer
- `get_collector_events` - Get recent events for a collector
- `get_collector_group` - Get collector group details by ID
- `get_collector_installer` - Get the installer download URL for a collector
- `get_collector_log_file` - Get a specific collector log file
- `get_collector_status_check` - Run a status check on a collector's services
- `get_debug_command_result` - Get the output of a collector debug command
- `get_netscan` - Get NetScan details
- `get_topology` - Get network topology information
- `list_collector_agent_log_levels` - List a collector's per-component log levels
- `list_collector_group_collectors` - List collectors belonging to a collector group
- `list_collector_groups` - List collector groups
- `list_collector_log_files` - List log files for a collector
- `list_collector_upgrade_history` - List collector upgrade history
- `list_collector_versions` - List available collector versions
- `list_collectors` - List monitoring collectors (agents)
- `list_netscans` - List network discovery scans
- `list_topologies` - List network topologies

**Write Operations:**
- `acknowledge_collector_down_alert` - Acknowledge a collector-down alert
- `batch_update_collector_agent_log_levels` - Batch update agent log levels for multiple collector components
- `create_collector` - Register a new collector
- `create_collector_group` - Create a collector group
- `create_netscan` - Create NetScan
- `delete_collector` - Delete a collector
- `delete_collector_group` - Delete a collector group
- `delete_netscan` - Delete netscan
- `execute_debug_command` - Run a debug command on a collector (async; returns sessionId)
- `restart_collector` - Restart a collector
- `trigger_collector_status_check` - Trigger an immediate collector status check
- `update_collector` - Modify collector settings
- `update_collector_agent_log_level` - Set a collector component's log level
- `update_collector_group` - Update a collector group
- `update_netscan` - Modify NetScan

### Website Monitoring

**Read-Only:**
- `link_website` - Generate direct link to website in LM UI
- `get_website` - Get website monitor details
- `get_website_checkpoint_data` - Get raw monitoring data for a website checkpoint
- `get_website_graph_by_name` - Get website graph data by graph name
- `get_website_graph_data` - Get rendered graph data for a website checkpoint
- `get_website_group` - Get website group details
- `get_website_group_sdt_history` - Get SDT history for a website group
- `get_website_sdt_history` - Get SDT history for a website
- `list_website_alerts` - List alerts for a website
- `list_website_checkpoints` - List available monitoring checkpoints
- `list_website_group_sdts` - List active SDTs on a website group
- `list_website_group_websites` - List website monitors in a group
- `list_website_groups` - List website groups
- `list_website_properties` - List properties for a website
- `list_website_sdts` - List scheduled down times (SDTs) for a website
- `list_websites` - List website monitors

**Write Operations:**
- `create_website` - Create new website monitor
- `create_website_group` - Create a website group
- `delete_website` - Delete website monitor
- `delete_website_group` - Delete a website group (optionally with children)
- `update_website` - Modify website monitor
- `update_website_group` - Update a website group

### Services & Service Insights

**Read-Only:**
- `get_service` - Get service details
- `get_service_group` - Get service group details
- `list_service_groups` - List service groups
- `list_services` - List business services
- `list_service_insights_rules` / `get_service_insights_rule` - Service Insights rules
- `get_service_insights_rule_datasources` / `get_service_insights_rule_metrics` / `get_service_insights_rule_stats` - Service Insights rule datasources, metrics, and stats
- `preview_service_insights_rule_group_hierarchy` / `preview_service_insights_rule_member_details` / `preview_service_insights_rule_member_instances` / `preview_service_insights_rule_services` - Preview Service Insights rule output

**Write Operations:**
- `create_service` / `update_service` / `delete_service` - Manage business services
- `create_service_group` / `update_service_group` / `delete_service_group` - Manage service groups
- `create_service_insights_rule` / `update_service_insights_rule` / `delete_service_insights_rule` - Manage Service Insights rules

### Alert Configuration

**Read-Only:**
- `get_escalation_chain` - Get escalation chain details
- `get_recipient_group` - Get recipient group details
- `list_escalation_chains` - List alert escalation chains
- `list_recipient_groups` - List recipient groups

**Write Operations:**
- `create_escalation_chain` - Create escalation chain
- `create_recipient_group` - Create recipient group
- `delete_escalation_chain` - Delete escalation chain
- `delete_recipient_group` - Delete recipient group
- `update_escalation_chain` - Modify escalation chain
- `update_recipient_group` - Modify recipient group

### Integrations

**Read-Only:**
- `get_ansible_integration` - Get Ansible integration configuration
- `get_integration` - Get integration details
- `list_integrations` - List third-party integrations

**Write Operations:**
- `create_ansible_integration` / `update_ansible_integration` - Create or update Ansible integration
- `create_integration` - Create new integration
- `delete_integration` - Delete integration
- `update_integration` - Modify integration

### Administration, Security & Tenants

**Read-Only:**
- `get_access_group` - Get access group details
- `get_role` - Get role details
- `get_tenant_registration` - Get tenant registration details
- `get_user` - Get user details
- `list_access_groups` - List access groups
- `list_all_api_tokens` - List API tokens across all users
- `list_api_tokens` - List API tokens for user
- `list_roles` - List user roles
- `list_tenants` - List managed tenants
- `list_users` - List users/admins

**Write Operations:**
- `create_access_group` / `update_access_group` / `delete_access_group` - Manage access groups
- `create_api_token` / `update_api_token` / `delete_api_token` - Manage API tokens
- `create_role` / `update_role` / `delete_role` - Manage custom roles and privileges
- `create_tenant_registration` / `update_tenant_registration` - Create or update tenant registration
- `create_user` / `update_user` / `delete_user` - Manage users (admins)

### Settings & LogicModules

**Read-Only:**
- `get_diagnostic_remediation_sources` / `get_diagnostic_remediation_results` - List assigned diagnostic/remediation modules and fetch execution results for a resource or alert
- `get_logicmodule_metadata` - Get LogicModule metadata
- `list_applies_to_functions` / `get_applies_to_function` - List or get AppliesTo Functions
- `list_diagnosticsources` / `get_diagnosticsource` - List or get DiagnosticSources
- `list_job_monitors` / `get_job_monitor` - List or get Job Monitors (BatchJobs)
- `list_oids` / `get_oid` - List or get SNMP OID (MIB) definitions
- `list_remediationsources` / `get_remediationsource` - List or get RemediationSources
- `list_topologysources` / `get_topologysource` - List or get TopologySources

**Write Operations:**
- `create_applies_to_function` / `update_applies_to_function` / `delete_applies_to_function` / `import_applies_to_function` - Create, update, delete, or import AppliesTo Functions
- `create_diagnosticsource` / `update_diagnosticsource` / `delete_diagnosticsource` / `import_diagnosticsource` - Create, update, delete, or import DiagnosticSources
- `create_job_monitor` / `update_job_monitor` / `delete_job_monitor` / `import_job_monitor` - Create, update, delete, or import Job Monitors (BatchJobs)
- `create_oid` / `update_oid` / `delete_oid` / `import_oid` - Create, update, delete, or import SNMP OID (MIB) definitions
- `create_remediationsource` / `update_remediationsource` / `delete_remediationsource` - Create, update, or delete RemediationSources
- `create_topologysource` / `update_topologysource` / `delete_topologysource` / `import_topologysource` - Create, update, delete, or import TopologySources
- `execute_diagnosticsource` - Manually trigger a DiagnosticSource module for a host
- `execute_remediation` - Manually trigger a RemediationSource script for a host
- `map_unmap_module_to_access_group` - Map or unmap LogicModules to access groups

### Properties & Group Configuration

**Read-Only:**
- `get_resource_group_datasource_alert_conf` - Get alert thresholds for a device group datasource
- `list_resource_group_alerts` - List alerts across a device group
- `list_resource_group_cluster_alert_confs` / `get_resource_group_cluster_alert_conf` - List or get cluster alert configurations for a device group
- `list_resource_group_datasources` / `get_resource_group_datasource` - List or get DataSources applied to a device group
- `list_resource_group_properties` / `get_resource_group_property` - List or get custom properties for a device group
- `list_resource_group_sdts` / `get_resource_group_sdt_history` - List active SDTs and SDT history for a device group
- `list_resource_properties` / `get_resource_property` - List or get custom properties for a device

**Write Operations:**
- `create_resource_group_cluster_alert_conf` / `update_resource_group_cluster_alert_conf` / `delete_resource_group_cluster_alert_conf` - Manage cluster alert configurations for a device group
- `create_resource_group_property` / `update_resource_group_property` / `delete_resource_group_property` - Add, update, or remove a device group property
- `create_resource_property` / `update_resource_property` / `delete_resource_property` - Add, update, or remove a custom property on a device
- `update_resource_group_datasource` - Update a datasource applied to a device group
- `update_resource_group_datasource_alert_conf` - Update group datasource alert thresholds

### Scheduled Down Time (SDT)

**Read-Only:**
- `get_sdt` - Get SDT details
- `list_sdts` - List scheduled down times

**Write Operations:**
- `create_resource_sdt` - Create scheduled down time for a resource/device
- `create_sdt` - Create scheduled down time for any target (device group, website, collector, instance, etc.)
- `delete_sdt` - Delete scheduled down time
- `update_sdt` - Modify a scheduled down time

### Operational Notes

**Read-Only:**
- `get_opsnote` - Get opsnote details
- `list_opsnotes` - List operational notes

**Write Operations:**
- `create_opsnote` - Create operational note
- `delete_opsnote` - Delete opsnote
- `update_opsnote` - Modify opsnote

### Audit & Compliance

**Read-Only:**
- `get_audit_log` - Get audit log entry details
- `list_audit_logs` - List audit trail logs (supports simple search via `query` parameter or advanced filtering via `filter` parameter)

### Cost Optimization

**Read-Only:**
- `get_cost_recommendation` - Get a single recommendation by its composite ID
- `list_cost_recommendation_categories` - List available recommendation categories
- `list_cost_recommendations` - List cloud cost optimization recommendations (filter by `recommendationCategory`/`recommendationStatus`)

### Log Management (Search, Pipelines, Queries, Partitions)

**Read-Only:**
- `list_log_alert_groups` / `get_log_alert_group` / `export_log_alert_groups` - List, get, or export log alert pipelines (groups)
- `list_log_alerts` / `get_log_alert` - List or get log alerts (pipeline processors)
- `list_log_partitions` / `get_log_partition` / `get_log_partition_retentions` - List or get log partitions and available retention options
- `list_log_query_groups` / `get_log_query_group` / `list_log_query_group_queries` / `list_log_query_groups_by_type` - List or get log query groups and saved queries
- `list_tracked_queries` / `get_tracked_query` - List or get tracked log queries
- `list_tracked_query_groups` / `get_tracked_query_group` - List or get tracked query groups
- `search_logs` / `poll_log_search` - Official REST API v3 log search & async result polling

**Write Operations:**
- `create_log_alert` / `update_log_alert` / `delete_log_alert` / `set_log_alert_status` - Create, update, delete, or enable/disable log alerts (pipeline processors)
- `create_log_alert_group` / `update_log_alert_group` / `delete_log_alert_group` / `import_log_alert_groups` - Create, update, delete, or import log alert pipelines (groups)
- `create_log_partition` / `update_log_partition` / `delete_log_partition` / `log_partition_action` - Create, update, delete, or pause/resume log partitions
- `create_log_query_group` / `update_log_query_group` / `delete_log_query_group` / `import_log_query_groups` / `move_log_queries` - Create, update, delete, or import log query groups and move saved queries between groups
- `create_tracked_query` / `update_tracked_query` / `delete_tracked_query` - Create, update (pause/resume), or delete tracked log queries
- `create_tracked_query_group` / `update_tracked_query_group` / `delete_tracked_query_group` - Create, update, or delete tracked query groups
- `stop_log_search` - Stop a running API v3 log search query

### OpenTelemetry (OTel) Metrics

**Read-Only:**
- `list_otel_metric_names` / `list_otel_metric_labels` / `list_otel_metric_label_values` - Discover OpenTelemetry metric names, labels, and label values
- `query_otel_metrics` / `query_otel_metrics_range` - Execute instant and range PromQL queries against OTel metrics

### Cloud Onboarding (AWS / Azure / GCP / SaaS)

**Read-Only (validation/discovery; no resources mutated):**
- `discover_azure_subscriptions` / `test_azure_account` / `verify_azure_storage_permissions` - Azure onboarding checks
- `get_aws_account_id` / `get_aws_external_id` - AWS trust configuration values
- `test_aws_account` / `verify_aws_billing_permissions` - Validate AWS credentials/permissions
- `test_gcp_account` - Validate GCP credentials
- `test_saas_account` - Validate SaaS account credentials

### Action Tools, Metrics & Account

**Read-Only:**
- `get_contract_info` - Get contract & usage information
- `get_external_api_stats` - Get external API usage statistics
- `get_focus_cost_usage` - Get FOCUS v1.3 Cost and Usage shaped usage export
- `get_integration_audit_logs` - Get integration audit logs
- `get_metrics_summary` / `get_metrics_usage` - Get push-metrics ingestion summary & usage statistics
- `list_resource_action_tools` / `search_action_tool_executions` - List resource action tools & search execution history
- `list_unmonitored_devices` - List discovered but unmonitored devices

**Write Operations:**
- `add_dns_mapping` - Add a DNS mapping
- `execute_action_tool` - Execute an action tool (Ansible playbook) for a resource

### Experimental Tools (Optional — Disabled by Default)

Enable explicitly via `--enable-experimental-tools` / `MCP_ENABLE_EXPERIMENTAL_TOOLS=true` (requires portal session auth via `LM_JSESSIONID` or `LM_USERNAME` + `LM_PASSWORD`). When enabled, any `exp_<name>` tool automatically disables the matching non-`exp_` standard tool and logs this at startup.

**Read-Only (unofficial API v4 — not officially supported by LogicMonitor):**
- `exp_search_logs` - Search LogicMonitor logs using LogicMonitor Query Language (LQL) (`raw`, `aggregate`, and `graph` queries, sync/async polling, cursor pagination). Disables standard `search_logs` when enabled. May change or stop working at any time.
- `exp_translate_log_query` - Translate a plain-English natural-language log query into LQL via Log Copilot (`POST /santaba/rest/log/query/english`), which can then be executed with `exp_search_logs`. Output is AI-generated (may require syntax/semantic review) and ignores time ranges (pass `startAtMS`/`endAtMS` separately). May change or stop working at any time.

### Summary

- **219 read-only tools** - Safe for production monitoring
- **192 write tools** - Require caution (disabled by default with `--read-only`)
- **411 total official tools** (**100% LogicMonitor OpenAPI v3 coverage**; `PUT` endpoints are intentionally omitted where `PATCH` is available to minimize the number of MCP tools)
- **2 optional experimental tools** (`exp_search_logs`, `exp_translate_log_query`) — disabled by default; when enabled, `exp_search_logs` shadows `search_logs`, resulting in **412** active tools in full mode or **220** in read-only mode

### OAuth Tool Scopes

When OAuth/OIDC authorization is enabled on HTTP/SSE transports, every tool requires `mcp:tools` plus a LogicMonitor access scope (`lm:admin` implies `lm:write` and `lm:read`; `lm:write` and `lm:users:manage` imply `lm:read`; resource-specific `:write` scopes imply their `:read` counterpart):

| Scope | Applies To |
|-------|------------|
| `lm:read` *(or granular `lm:alerts:read`, `lm:dashboards:read`)* | Read-only tools (218 official + 2 experimental; `list_users` requires `lm:admin`) |
| `lm:write` *(or granular `lm:alerts:write`, `lm:devices:write`, `lm:dashboards:write`)* | Standard write operations (152 tools) |
| `lm:users:manage` | User, API token, and role write operations (`create`/`update`/`delete` for users, API tokens, and roles — 9 tools) |
| `lm:admin` | High-risk administrative and execution operations (32 tools): remote execution (`execute_debug_command`, `execute_diagnosticsource`, `execute_remediation`, `execute_action_tool`), script-bearing LogicModule writes (`datasource`, `configsource`, `eventsource`, `property_rule`, `diagnosticsource`, `remediationsource`), Ansible integration writes (`create_ansible_integration`, `update_ansible_integration`), tenant registration writes (`create_tenant_registration`, `update_tenant_registration`), and `list_users` |

## Security Considerations

### Authentication by Transport Mode

| Transport | Authentication | Security Level | Use Case |
|-----------|---------------|----------------|----------|
| **STDIO** | Not required (local process) | ✅ Secure | Claude Desktop, local CLI |
| **SSE/HTTP** (no auth) | None (default: `OAUTH_PROVIDER=none`) | ⚠️ **Development only** | Local testing |
| **SSE/HTTP** (bearer) | Static token via `MCP_BEARER_TOKEN` | ✅ Secure (with HTTPS) | API clients, internal services |
| **SSE/HTTP** (OAuth) | OAuth/OIDC provider | ✅ Secure (with HTTPS) | Web applications, enterprise SSO |

### Read-Only Mode (Recommended)

For production monitoring, enable read-only mode to prevent accidental modifications:

```bash
npm start -- --read-only
# or
export MCP_READ_ONLY=true
npm start
```

This disables all 192 write operations, leaving only 219 safe read-only tools.

### Authentication Setup

#### Development (No Authentication)
```bash
# Default configuration - no authentication required
export LM_COMPANY=mycompany
export LM_BEARER_TOKEN=your-lm-token
export MCP_TRANSPORT=sse
export OAUTH_PROVIDER=none  # or omit - this is the default
npm start
```

**⚠️ Warning:** Unauthenticated access allows anyone to connect. Use only in trusted environments.

#### Production - Bearer Token (Simple)
```bash
# Generate a strong token
export MCP_BEARER_TOKEN=$(openssl rand -base64 32)
export OAUTH_PROVIDER=none

# Enable TLS
export MCP_TLS_CERT_FILE=/path/to/cert.pem
export MCP_TLS_KEY_FILE=/path/to/key.pem

# Start server
npm start -- --transport sse
```

Clients must include the token:
```bash
curl -H "Authorization: Bearer YOUR_TOKEN" https://localhost:3000/health
```

#### Production - OAuth (Enterprise)
```bash
# Configure OAuth provider
export OAUTH_PROVIDER=github  # github, google, azure, okta, auth0, custom
export OAUTH_CLIENT_ID=your-client-id
export OAUTH_CLIENT_SECRET=your-client-secret
export OAUTH_SESSION_SECRET=$(openssl rand -hex 32)
export OAUTH_CALLBACK_URL=https://your-domain.com/auth/callback

# Enable TLS
export MCP_TLS_CERT_FILE=/path/to/cert.pem
export MCP_TLS_KEY_FILE=/path/to/key.pem

# Start server
npm start -- --transport sse
```

Users authenticate via browser at `/auth/login`.

#### Production - Combined (Flexible)
```bash
# Both OAuth and bearer token enabled
export OAUTH_PROVIDER=github
export OAUTH_CLIENT_ID=your-client-id
export OAUTH_CLIENT_SECRET=your-client-secret
export MCP_BEARER_TOKEN=$(openssl rand -base64 32)

# Users: OAuth login via browser
# APIs: Bearer token in Authorization header
```

### API Token Security

**LogicMonitor API Token (`LM_BEARER_TOKEN`):**
- Never commit to version control
- Use environment variables or `.env` files (`.env` is in `.gitignore`)
- Rotate regularly (monthly recommended)
- Use minimal required permissions in LogicMonitor portal

**Experimental Portal Session Credentials (`LM_JSESSIONID`, `LM_USERNAME`, `LM_PASSWORD`):**
- Only configure these if you enable experimental log tools (`MCP_ENABLE_EXPERIMENTAL_TOOLS=true`)
- Never commit to version control or pass on shared command histories when avoidable (prefer environment variables or `.env`)
- When using `LM_USERNAME` + `LM_PASSWORD`, use a dedicated least-privilege local account (e.g. read-only with `Logs & Traces -> Logs (View)` and `Partitions (View)`)
- Treat `LM_JSESSIONID` as a sensitive session secret (equivalent to an active portal login)

**MCP Server Token (`MCP_BEARER_TOKEN`):**
- Generate strong tokens (32+ bytes): `openssl rand -base64 32`
- Store securely (environment variables, secrets management)
- Never expose in logs or error messages
- Rotate regularly
- Use different tokens for different environments

### Network Security

**Required for Production SSE/HTTP:**
- ✅ **HTTPS/TLS**: Always use encrypted connections (`MCP_TLS_CERT_FILE`, `MCP_TLS_KEY_FILE`)
- ✅ **Authentication**: Enable bearer token or OAuth (never run unauthenticated in production)
- ✅ **Firewall**: Restrict access by IP/network
- ✅ **Rate Limiting**: Built-in automatic rate limiting
- ⚡ **Monitoring**: Use `/health` endpoint for health checks

**Optional (Defense in Depth):**
- Use reverse proxy (nginx, Caddy) for additional security layers
- Implement WAF (Web Application Firewall)
- Use VPN or bastion hosts for sensitive environments
- Enable audit logging (`--log-format json --log-level info`)


### Security Checklist for Production

- [ ] Read-only mode enabled (`MCP_READ_ONLY=true`)
- [ ] HTTPS/TLS configured (`MCP_TLS_CERT_FILE`, `MCP_TLS_KEY_FILE`)
- [ ] Authentication enabled (`MCP_BEARER_TOKEN` or OAuth configured)
- [ ] CSRF protection enabled (automatic with OAuth)
- [ ] LogicMonitor API token rotated recently
- [ ] `.env` file not in version control
- [ ] Firewall rules restrict access to authorized IPs
- [ ] Health check endpoint monitored (`/health`)
- [ ] Logs reviewed regularly
- [ ] Minimal LogicMonitor API permissions granted

## Development

### Build, Lint, Test

```bash
npm run build          # Compile TypeScript to build/
npm run lint           # ESLint
npm test               # Run the Jest suite (ESM via ts-jest)
npm run test:coverage  # Run with coverage thresholds
```

### OpenAPI / Swagger-Derived Generators

Two committed modules are generated from the LogicMonitor API v3 specification so the
server and its tests stay in lock-step with the official API. `generate:field-schemas`
reads `spec/lm-openapi-v3.json` by default (and also supports Swagger 2.0 via
`--spec-type swagger` / `--spec <path>`):

```bash
npm run generate:field-schemas   # -> src/api/field-schemas.ts (strict `fields` validation, OpenAPI v3 default)
npm run generate:fixtures        # -> src/api/fixtures.ts (schema-accurate test fixtures)
```

### Test Fixtures & Mock Client

Unit tests use Swagger-derived fixtures (`src/api/fixtures.ts`) via helpers in
`src/api/fixtures-helpers.ts`, so mocked API responses match the real LM payload
shapes (correct field names, plausible values) instead of ad-hoc inline objects:

```ts
import { createMockClient, lmFixture, lmListResponse } from './fixtures-helpers.js';

const client = createMockClient();                 // jest.Mocked<LogicMonitorClient>, reads pre-wired to fixtures
const device = lmFixture('Device', { id: 7 });     // schema-accurate single resource
const page = lmListResponse([device], { total: 1 });// LM list pagination envelope
```

A drift test (`src/api/fixtures.test.ts`) validates every fixture field against
the generated field schemas and verifies the mock client mirrors the real client
surface.

## Troubleshooting

### "LogicMonitor credentials are required"

Ensure you've set `LM_COMPANY` and `LM_BEARER_TOKEN`:

```bash
export LM_COMPANY=mycompany
export LM_BEARER_TOKEN=your-token
```

Or use CLI flags:

```bash
npm start -- --lm-company mycompany --lm-bearer-token "your-token"
```

### Rate Limiting

The server automatically handles rate limits with exponential backoff. If you encounter persistent rate limiting:

1. Reduce concurrent requests
2. Enable `--debug` to see rate limit details
3. Contact LogicMonitor support to increase your rate limits

### Connection Issues

```bash
# Test with debug logging
npm start -- --debug --log-level debug

# Verify credentials
curl -H "Authorization: Bearer YOUR_TOKEN" \
  https://YOUR_COMPANY.logicmonitor.com/santaba/rest/device/devices?size=1
```

### Tool Not Found

Enable specific tools:

```bash
npm start -- --enabled-tools "list_resources,get_resource"
```

Or check if read-only mode is excluding write operations:

```bash
# Show all tools (including write operations)
export MCP_READ_ONLY=false
npm start
```

### Authentication Issues

**"401 Unauthorized" when connecting to SSE/HTTP:**
- Check that `MCP_BEARER_TOKEN` is set and matches the token in your request
- For OAuth, ensure you've logged in at `/auth/login`
- Verify token hasn't expired (OAuth tokens expire, static tokens don't)

**"No authentication configured" warning:**
- This is expected when `OAUTH_PROVIDER=none` and `MCP_BEARER_TOKEN` is not set
- For development, this is fine - server allows unauthenticated access
- For production, configure authentication (see Security Considerations above)

**OAuth login not working:**
- Verify `OAUTH_PROVIDER`, `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET` are set correctly
- Check callback URL matches OAuth provider configuration
- Review server logs for detailed error messages (`--debug --log-level debug`)

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run `npm run lint` and `npm run build`
5. Submit a pull request
