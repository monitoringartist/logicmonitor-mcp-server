/**
 * STDIO transport runner for the LogicMonitor (LM) MCP server.
 *
 * Extracted from the unified entry point; `index.ts` calls `runStdio` when the
 * configured transport is "stdio".
 */

import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { LogicMonitorClient } from '../api/client.js';
import { LogicMonitorHandlers } from '../api/handlers.js';
import { getLogicMonitorTools } from '../api/tools.js';
import { buildCollapsedTools } from '../api/tools/collapse.js';
import { createServer } from './server.js';
import { ServerConfig } from '../utils/core/cli-config.js';

export function runStdio(appConfig: ServerConfig, version: string): void {
  const SERVER_VERSION = version;
  const LM_COMPANY = appConfig.lmCompany;
  const LM_BEARER_TOKEN = appConfig.lmBearerToken;
  const ONLY_READONLY_TOOLS = appConfig.readOnly;
  const ENABLE_EXPERIMENTAL_TOOLS = appConfig.enableExperimentalTools;

  // STDIO mode: Simple local transport (no authentication needed)
  console.error('🚀 Starting LogicMonitor MCP Server in STDIO mode...');

  // Initialize LogicMonitor client and handlers
  let lmClient: LogicMonitorClient | undefined = undefined;
  let lmHandlers: LogicMonitorHandlers | undefined = undefined;

  if (LM_COMPANY && LM_BEARER_TOKEN) {
    lmClient = new LogicMonitorClient({
      company: LM_COMPANY,
      bearerToken: LM_BEARER_TOKEN,
      username: appConfig.lmUsername,
      password: appConfig.lmPassword,
      jsessionId: appConfig.lmJsessionId,
    });
    lmHandlers = new LogicMonitorHandlers(lmClient, {
      collapseToolsLevel1: appConfig.collapseToolsLevel1,
      collapseToolsLevel2: appConfig.collapseToolsLevel2,
      readOnly: ONLY_READONLY_TOOLS,
      enableExperimentalTools: ENABLE_EXPERIMENTAL_TOOLS,
    });
    console.error('✅ LogicMonitor credentials configured');
  } else {
    console.error('⚠️  Warning: LM_COMPANY and LM_BEARER_TOKEN not set');
    console.error('⚠️  Tools will be listed but will fail when executed');
    console.error('⚠️  Please set environment variables to use the tools');
  }

  if (ENABLE_EXPERIMENTAL_TOOLS) {
    console.error('🧪 Experimental MCP tools enabled (unofficial LogicMonitor APIs; may change or stop working at any time)');
    const hasPortalAuth = Boolean(appConfig.lmJsessionId || (appConfig.lmUsername && appConfig.lmPassword));
    if (!hasPortalAuth) {
      console.error('⚠️  Note: Experimental log tools (exp_search_logs, exp_translate_log_query) require LM_JSESSIONID or local LM_USERNAME + LM_PASSWORD');
    } else if (lmClient && appConfig.lmJsessionId && appConfig.lmJsessionIdKeepaliveMinutes > 0) {
      if (lmClient.startJsessionIdKeepalive(appConfig.lmJsessionIdKeepaliveMinutes)) {
        console.error(`🔄 JSESSIONID idle keepalive enabled (pings after ${appConfig.lmJsessionIdKeepaliveMinutes} min of inactivity)`);
      }
    }
  }

  // Get filtered tools
  let TOOLS = getLogicMonitorTools(ONLY_READONLY_TOOLS, ENABLE_EXPERIMENTAL_TOOLS);

  // Filter by enabled tools if specified
  if (appConfig.enabledTools && appConfig.enabledTools.length > 0) {
    const originalCount = TOOLS.length;
    TOOLS = TOOLS.filter(tool => appConfig.enabledTools!.includes(tool.name));
    console.error(`ℹ️  Filtered tools by enabled tools list: ${originalCount} -> ${TOOLS.length} tools`);

    if (TOOLS.length === 0) {
      console.error('⚠️  No tools match the enabled tools list! Check your MCP_ENABLED_TOOLS configuration.');
    }

    const knownToolNames = getLogicMonitorTools(ONLY_READONLY_TOOLS, ENABLE_EXPERIMENTAL_TOOLS).map(t => t.name);
    const unknownTools = appConfig.enabledTools.filter(name => !knownToolNames.includes(name));
    if (unknownTools.length > 0) {
      console.error('⚠️  Unknown tools in enabled tools list:', unknownTools.join(', '));
    }
  }

  // Collapse per-verb tools into manage_<resource> tools if enabled
  if (appConfig.collapseToolsLevel1) {
    const beforeCount = TOOLS.length;
    TOOLS = buildCollapsedTools(TOOLS, { level2: appConfig.collapseToolsLevel2 }).tools;
    const levelLabel = appConfig.collapseToolsLevel2 ? 'level 1+2' : 'level 1';
    console.error(`ℹ️  Collapsed tools (${levelLabel}): ${beforeCount} -> ${TOOLS.length} tools`);
  }

  // Start the STDIO server using MCP SDK v2 serveStdio (supports both 2026-07-28 and 2025-era clients)
  const cleanups: Array<() => Promise<void>> = [];
  const handle = serveStdio(
    () => {
      const instance = createServer({
        version: SERVER_VERSION,
        tools: TOOLS,
        lmClient,
        lmHandlers,
        enablePeriodicUpdates: false, // Disable periodic updates for STDIO
      });
      cleanups.push(instance.cleanup);
      return instance.server;
    },
    {
      onerror: (error) => {
        console.error('Server error:', error);
      },
    },
  );

  console.error(`LogicMonitor MCP Server v${SERVER_VERSION} running on stdio`);
  if (LM_COMPANY && LM_BEARER_TOKEN) {
    console.error(`LogicMonitor credentials configured for company: ${LM_COMPANY}`);
  }
  console.error(`Available tools: ${TOOLS.length}${ONLY_READONLY_TOOLS ? ' (read-only mode)' : ''}`);

  const shutdown = async (signal: string) => {
    console.error(`\n🛑 Received ${signal}, shutting down gracefully...`);
    lmClient?.stopJsessionIdKeepalive();
    await handle.close().catch(() => {});
    await Promise.all(cleanups.map(fn => fn()));
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}
