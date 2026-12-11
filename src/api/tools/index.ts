/**
 * LogicMonitor (LM) MCP tool definitions.
 *
 * Aggregates the per-domain tool arrays into a single registry and exposes
 * the public `getLogicMonitorTools` accessor. Splitting by domain keeps each
 * file reviewable; the combined order is irrelevant because the accessor
 * sorts by name.
 */

import { Tool } from '@modelcontextprotocol/server';
import {
  buildCollapsedTools,
  type CollapseResult,
  type CollapsedToolRoute,
} from './collapse.js';
import { devicesTools } from './devices.js';
import { deviceGroupsTools } from './device-groups.js';
import { alertsTools } from './alerts.js';
import { collectorsTools } from './collectors.js';
import { datasourcesTools } from './datasources.js';
import { instancesTools } from './instances.js';
import { dashboardsTools } from './dashboards.js';
import { reportsTools } from './reports.js';
import { websitesTools } from './websites.js';
import { usersTools } from './users.js';
import { sdtTools } from './sdt.js';
import { configsourcesTools } from './configsources.js';
import { auditTools } from './audit.js';
import { accessGroupsTools } from './access-groups.js';
import { eventsourcesTools } from './eventsources.js';
import { escalationTools } from './escalation.js';
import { propertyRulesTools } from './property-rules.js';
import { logsourcesTools } from './logsources.js';
import { opsnotesTools } from './opsnotes.js';
import { servicesTools } from './services.js';
import { jobMonitorsTools } from './job-monitors.js';
import { diagnosticsTools } from './diagnostics.js';
import { logicmodulesTools } from './logicmodules.js';
import { topologyTools } from './topology.js';
import { cloudTools } from './cloud.js';
import { integrationsTools } from './integrations.js';
import { miscTools } from './misc.js';
import { netscansTools } from './netscans.js';
import { costOptimizationTools } from './cost-optimization.js';
import { experimentalTools } from './experimental.js';
import { applyToolParamAliases } from '../param-aliases.js';

const ALL_LOGICMONITOR_TOOLS: Tool[] = [
  ...devicesTools,
  ...deviceGroupsTools,
  ...alertsTools,
  ...collectorsTools,
  ...datasourcesTools,
  ...instancesTools,
  ...dashboardsTools,
  ...reportsTools,
  ...websitesTools,
  ...usersTools,
  ...sdtTools,
  ...configsourcesTools,
  ...auditTools,
  ...accessGroupsTools,
  ...eventsourcesTools,
  ...escalationTools,
  ...propertyRulesTools,
  ...logsourcesTools,
  ...opsnotesTools,
  ...servicesTools,
  ...jobMonitorsTools,
  ...diagnosticsTools,
  ...logicmodulesTools,
  ...topologyTools,
  ...cloudTools,
  ...integrationsTools,
  ...miscTools,
  ...netscansTools,
  ...costOptimizationTools,
];

// Make tools forgiving of common LM-native parameter-name variants
// (e.g. deviceGroupId -> groupId, hdsId -> deviceDataSourceId).
applyToolParamAliases(ALL_LOGICMONITOR_TOOLS);
applyToolParamAliases(experimentalTools);

export const EXPERIMENTAL_TOOL_PREFIX = 'exp_';
export const READONLY_TOOL_PRESET = '@readonly';

export interface ExperimentalToolOverride {
  /** Standard (non-experimental) tool disabled because its exp_ counterpart is enabled. */
  disabledTool: string;
  /** The enabled experimental tool that replaces it. */
  experimentalTool: string;
}

const STANDARD_TOOL_NAME_SET: ReadonlySet<string> = new Set(
  ALL_LOGICMONITOR_TOOLS.map(tool => tool.name),
);

const EXPERIMENTAL_TOOL_NAME_SET: ReadonlySet<string> = new Set(
  experimentalTools.map(tool => tool.name),
);

/** Names of all experimental tools (disabled unless explicitly opted in). */
export function getExperimentalToolNames(): string[] {
  return [...EXPERIMENTAL_TOOL_NAME_SET].sort();
}

/** Whether a tool is marked as experimental (uses unofficial/internal LM APIs). */
export function isExperimentalTool(name: string): boolean {
  return EXPERIMENTAL_TOOL_NAME_SET.has(name);
}

/**
 * Filter a tool list so that whenever an experimental `exp_<name>` tool is
 * present, the matching non-experimental `<name>` tool is removed.
 * Returns the filtered tool list and the list of disabled standard tools.
 */
export function applyExperimentalToolOverrides(tools: Tool[]): {
  tools: Tool[];
  overrides: ExperimentalToolOverride[];
} {
  const shadowedBy = new Map<string, string>();
  for (const tool of tools) {
    if (EXPERIMENTAL_TOOL_NAME_SET.has(tool.name) && tool.name.startsWith(EXPERIMENTAL_TOOL_PREFIX)) {
      const standardName = tool.name.slice(EXPERIMENTAL_TOOL_PREFIX.length);
      if (STANDARD_TOOL_NAME_SET.has(standardName)) {
        shadowedBy.set(standardName, tool.name);
      }
    }
  }

  if (shadowedBy.size === 0) {
    return { tools: [...tools], overrides: [] };
  }

  const filteredTools = tools.filter(
    tool => EXPERIMENTAL_TOOL_NAME_SET.has(tool.name) || !shadowedBy.has(tool.name),
  );
  const overrides: ExperimentalToolOverride[] = Array.from(shadowedBy.entries())
    .map(([disabledTool, experimentalTool]) => ({ disabledTool, experimentalTool }))
    .sort((a, b) => a.disabledTool.localeCompare(b.disabledTool));

  return { tools: filteredTools, overrides };
}

/**
 * Expand preset tokens (currently `@readonly`) in an `enabledTools` allowlist
 * into concrete tool names. Unknown entries are preserved verbatim so callers
 * can still report typos in `unknownEnabledTools`.
 */
export function expandEnabledToolNames(
  enabledTools: readonly string[],
  includeExperimental: boolean = false,
): string[] {
  const expanded: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name);
      expanded.push(name);
    }
  };

  for (const rawEntry of enabledTools) {
    const entry = rawEntry.trim();
    if (!entry) {
      continue;
    }
    if (entry.toLowerCase() === READONLY_TOOL_PRESET) {
      const readOnlyPool = includeExperimental
        ? getAllDeclaredLogicMonitorTools(true)
        : getLogicMonitorTools(true, false);
      for (const tool of readOnlyPool) {
        add(tool.name);
      }
    } else {
      add(entry);
    }
  }

  return expanded;
}

/**
 * Return standard tools shadowed by enabled experimental `exp_*` tools.
 * If `enabledToolNames` is provided, only experimental tools included in that
 * list (after expanding presets such as `@readonly`) shadow their standard
 * counterparts.
 */
export function getExperimentalToolOverrides(
  onlyReadOnly: boolean = false,
  enabledToolNames?: readonly string[],
): ExperimentalToolOverride[] {
  const expandedEnabled = enabledToolNames && enabledToolNames.length > 0
    ? expandEnabledToolNames(enabledToolNames, true)
    : undefined;
  const enabledSet = expandedEnabled && expandedEnabled.length > 0
    ? new Set(expandedEnabled)
    : undefined;

  const activeExpTools = experimentalTools.filter(tool => {
    if (onlyReadOnly && tool.annotations?.readOnlyHint !== true) {
      return false;
    }
    if (enabledSet && !enabledSet.has(tool.name)) {
      return false;
    }
    return true;
  });

  return applyExperimentalToolOverrides(activeExpTools).overrides;
}

/**
 * If `toolName` is a standard tool shadowed by an enabled `exp_<toolName>`
 * experimental tool, return that experimental tool's name; otherwise undefined.
 */
export function getShadowingExperimentalTool(
  toolName: string,
  onlyReadOnly: boolean = false,
  enabledToolNames?: readonly string[],
): string | undefined {
  if (EXPERIMENTAL_TOOL_NAME_SET.has(toolName) || !STANDARD_TOOL_NAME_SET.has(toolName)) {
    return undefined;
  }
  const overrides = getExperimentalToolOverrides(onlyReadOnly, enabledToolNames);
  return overrides.find(override => override.disabledTool === toolName)?.experimentalTool;
}

/**
 * Return every declared LogicMonitor tool (both standard and experimental,
 * before experimental override deduplication), optionally filtered by
 * read-only status and sorted alphabetically by name.
 */
export function getAllDeclaredLogicMonitorTools(onlyReadOnly: boolean = false): Tool[] {
  const pool = [...ALL_LOGICMONITOR_TOOLS, ...experimentalTools];
  const tools = onlyReadOnly
    ? pool.filter(tool => tool.annotations?.readOnlyHint === true)
    : pool;
  return [...tools].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Get LogicMonitor tools, optionally filtered by read-only status and
 * experimental opt-in. When `includeExperimental` is true, any standard tool
 * that has an enabled `exp_<name>` counterpart is disabled in favor of the
 * experimental tool.
 * @param onlyReadOnly - If true, only return tools with readOnlyHint: true
 * @param includeExperimental - If true, also include experimental tools (default: false)
 * @returns Array of Tool definitions sorted alphabetically by name
 */
export function getLogicMonitorTools(
  onlyReadOnly: boolean = false,
  includeExperimental: boolean = false,
): Tool[] {
  const pool = includeExperimental
    ? [...ALL_LOGICMONITOR_TOOLS, ...experimentalTools]
    : ALL_LOGICMONITOR_TOOLS;

  const filtered = onlyReadOnly
    ? pool.filter(tool => {
      const readOnlyHint = tool.annotations?.readOnlyHint;
      return readOnlyHint === true;
    })
    : pool;

  const tools = includeExperimental
    ? applyExperimentalToolOverrides(filtered).tools
    : filtered;

  // Sort tools alphabetically by name
  return [...tools].sort((a, b) => a.name.localeCompare(b.name));
}

export interface ResolveServerToolsOptions {
  readOnly?: boolean;
  enableExperimentalTools?: boolean;
  enabledTools?: readonly string[];
  collapseToolsLevel1?: boolean;
  collapseToolsLevel2?: boolean;
}

export interface ResolveServerToolsResult {
  /** Final advertised tools (filtered, exp-overridden, and optionally collapsed). */
  tools: Tool[];
  /** Collapsed tool routing table when collapseToolsLevel1 is enabled. */
  collapseRoutes?: Map<string, CollapsedToolRoute>;
  /** Full collapse result (routes + consumed map) when collapseToolsLevel1 is enabled. */
  collapseResult?: CollapseResult;
  /** Standard tools disabled because an enabled exp_* tool shadows them. */
  overrides: ExperimentalToolOverride[];
  /** Names in enabledTools that did not match any available candidate tool. */
  unknownEnabledTools: string[];
  /** Count of candidate tools before enabledTools filtering. */
  candidateCount: number;
  /** Count of tools immediately before collapsing. */
  preCollapseCount: number;
}

/**
 * Single source of truth for resolving the server's active tool list across
 * STDIO, HTTP, and handler dispatch:
 *   1. Select candidate tools (read-only / experimental opt-in)
 *   2. Apply optional `enabledTools` allowlist and report unknown tool names
 *   3. Disable standard tools shadowed by enabled `exp_*` experimental tools
 *   4. Optionally collapse tools (Level 1 / Level 2)
 */
export function resolveServerTools(
  options: ResolveServerToolsOptions = {},
): ResolveServerToolsResult {
  const readOnly = options.readOnly === true;
  const enableExperimental = options.enableExperimentalTools === true;

  const candidates: Tool[] = enableExperimental
    ? getAllDeclaredLogicMonitorTools(readOnly)
    : getLogicMonitorTools(readOnly, false);

  let tools: Tool[] = candidates;
  const unknownEnabledTools: string[] = [];

  if (options.enabledTools && options.enabledTools.length > 0) {
    const expandedEnabled = expandEnabledToolNames(options.enabledTools, enableExperimental);
    const enabledSet = new Set(expandedEnabled);
    const candidateNames = new Set(candidates.map(t => t.name));
    for (const name of expandedEnabled) {
      if (!candidateNames.has(name)) {
        unknownEnabledTools.push(name);
      }
    }
    tools = tools.filter(t => enabledSet.has(t.name));
  }

  let overrides: ExperimentalToolOverride[] = [];
  if (enableExperimental) {
    const overrideResult = applyExperimentalToolOverrides(tools);
    tools = overrideResult.tools;
    overrides = overrideResult.overrides;
  }

  const preCollapseCount = tools.length;
  let collapseResult: CollapseResult | undefined;

  if (options.collapseToolsLevel1) {
    collapseResult = buildCollapsedTools(tools, {
      level2: options.collapseToolsLevel2 === true,
    });
    tools = collapseResult.tools;
  }

  return {
    tools,
    collapseRoutes: collapseResult?.routes,
    collapseResult,
    overrides,
    unknownEnabledTools,
    candidateCount: candidates.length,
    preCollapseCount,
  };
}
