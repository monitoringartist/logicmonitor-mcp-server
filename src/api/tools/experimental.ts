/**
 * Experimental LogicMonitor (LM) MCP tool definitions.
 *
 * Experimental tools use the `exp_` prefix to distinguish them from stable
 * production tools. They rely on unofficial / internal LogicMonitor APIs that
 * are NOT officially supported by LogicMonitor and may change or stop working
 * at any time. They are disabled by default and only exposed when
 * `--enable-experimental-tools` / `MCP_ENABLE_EXPERIMENTAL_TOOLS=true` is set
 * along with experimental authentication.
 */

import { Tool } from '@modelcontextprotocol/server';

export const experimentalTools: Tool[] = [
  {
    name: 'exp_search_logs',
    description: '[EXPERIMENTAL] Search/query LogicMonitor (LM) logs using LogicMonitor Query Language (LQL). ' +
      '\n\n**LogicMonitor Query Language (LQL) Syntax** (https://www.logicmonitor.com/support/lm-logs/logs-query-language/logs-search-cheatsheet): ' +
      '\nQueries filter logs first and optionally pipe (`|`) results into aggregation/formatting stages (`[filter] | [stage 1] | [stage 2]`). ' +
      '\n- Common built-in fields: `_partition` (e.g. `_partition=default`), `_message`, `_resource.name`, `_size`, `_bucket`. ' +
      '\n- Operators: `=` / `!=` (exact), `~` / `!~` (contains / pattern match), `>`, `<`, `>=`, `<=`, logical `AND`, `OR`, `NOT`, wildcard `*`. ' +
      '\n- Pipe stages: `count`, `sum(_size)`, `bucket(span=1m|1h)`, `by <field>`, `num(<expr>) as <alias>`, `sort by <field> desc|asc`, `limit <N>`. ' +
      '\n- Examples: ' +
      '\n  - Raw all logs in default partition: `_partition=default *` (`queryType: "raw"`) ' +
      '\n  - Raw error logs on a host: `_partition=default _resource.name="host-01" AND _message ~ "error"` (`queryType: "raw"`) ' +
      '\n  - Top 10 hosts with errors: `_partition=default _message ~ "error" | count by _resource.name | sort by _count desc | limit 10` (`queryType: "aggregate"`) ' +
      '\n  - Log volume in GB per minute: `_partition=default * | bucket(span=1m) | sum(_size) by _bucket | num(_sum/1000000000) as GB` (`queryType: "aggregate"`) ' +
      '\n\n**Generating Queries with `exp_translate_log_query`:** If you are unsure how to write an LQL expression, you can call `exp_translate_log_query` first with a plain-English request to draft a candidate LQL query. **Note:** `exp_translate_log_query` is AI-generated (Log Copilot) and may not always produce valid LQL syntax or match the exact intended meaning — review the returned LQL (including `_partition=<name>` scoping), pass `startAtMS`/`endAtMS` separately, and adjust if needed. ' +
      '\n\n**Query Types:** ' +
      '\n- `raw` (default): Return matching log entries (use when query has no `|` aggregation). Supports cursor pagination via `queryId` + `cursor` when `meta.isLastPage` is `false`. ' +
      '\n- `aggregate`: Return aggregated metrics/buckets (use when query contains `|` pipe aggregations). ' +
      '\n- `graph`: Return graph-formatted log query results. ' +
      '\n\n**Sync vs. Async:** Use `isAsync: false` (default) for short windows (e.g. last 5–15 minutes). Use `isAsync: true` for larger time windows (1h+) to avoid gateway timeouts — when `waitForCompletion` is `true` (default), the tool automatically polls until `meta.progress` reaches `1`. ' +
      '\n\n**Time Range:** `startAtMS` and `endAtMS` are epoch **milliseconds** (e.g. `Date.now() - 900000` to `Date.now()`). If omitted, defaults to the last 15 minutes. ' +
      '\n\n**Related tools:** "exp_translate_log_query".',
    annotations: {
      title: '[Experimental] Search/query logs',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'LogicMonitor Query Language (LQL) expression (e.g. "_partition=default *", "_partition=default _message ~ \\"error\\"", or "_partition=default _message ~ \\"error\\" | count by _resource.name | sort by _count desc | limit 10"). Tip: use exp_translate_log_query to draft an LQL expression from plain English (review output since it is AI-generated). Defaults to "*" for a new search.',
        },
        startAtMS: {
          type: 'number',
          description: 'Search range start time in epoch milliseconds (e.g. 1700000000000). Defaults to 15 minutes before endAtMS.',
        },
        endAtMS: {
          type: 'number',
          description: 'Search range end time in epoch milliseconds (e.g. 1700003600000). Defaults to the current time.',
        },
        queryType: {
          type: 'string',
          enum: ['raw', 'aggregate', 'graph'],
          description: 'Log query type: "raw" (default), "aggregate", or "graph".',
        },
        perPageCount: {
          type: 'number',
          description: 'Number of results to return per page (default: 50; e.g. 10, 50, 300).',
        },
        isAsync: {
          type: 'boolean',
          description: 'Whether to run the search asynchronously (default: false). Recommended true for larger time windows (1h+) to avoid HTTP gateway timeouts.',
        },
        waitForCompletion: {
          type: 'boolean',
          description: 'When isAsync is true, automatically poll until meta.progress reaches 1 (default: true). Set false to return immediately with queryId and progress for manual polling.',
        },
        pollIntervalMs: {
          type: 'number',
          description: 'Polling interval in milliseconds when isAsync and waitForCompletion are true (default: 2000, range: 50-30000).',
        },
        maxPollAttempts: {
          type: 'number',
          description: 'Maximum number of poll attempts when isAsync and waitForCompletion are true (default: 30, max: 120).',
        },
        queryId: {
          type: 'string',
          description: 'Existing queryId from a previous exp_search_logs response. Pass alone to poll an in-progress async query, or together with cursor (and original query/time range) to fetch the next page of raw results.',
        },
        cursor: {
          type: 'string',
          description: 'Pagination cursor from meta.cursor of a previous raw log search response when meta.isLastPage is false. Must be paired with queryId.',
        },
        fields: {
          type: 'array',
          description: 'Optional list of specific log fields to include in the response.',
          items: {
            type: 'string',
          },
        },
        allowSearchUpToPartitionLimit: {
          type: 'boolean',
          description: 'Whether to allow searching up to the partition limit (default: false).',
        },
      },
      additionalProperties: false,
      required: [],
    },
  },
  {
    name: 'exp_translate_log_query',
    description: '[EXPERIMENTAL] Translate a plain-English natural-language log query into LogicMonitor Query Language (LQL) using LogicMonitor Log Copilot. ' +
      '\n\n**⚠️ Warning:** The returned LQL expression is AI-generated by LogicMonitor Log Copilot and **may not always have valid syntax or the exact intended meaning**. Always inspect the generated query before or after running `exp_search_logs` (check field names, operators, aggregations, and `_partition=<name>` scoping) and refine it manually if needed. ' +
      '\n\n**How to Use with `exp_search_logs`:** ' +
      '\n- Returns `{ query, notification }` where `query` is the generated LQL expression and `notification` contains any warning metadata (e.g. `success-with-warning` if a time range was mentioned). ' +
      '\n- **Time ranges are ignored by Log Copilot:** pass `startAtMS` and `endAtMS` separately when executing the generated LQL with `exp_search_logs`. ' +
      '\n- **Partition scoping:** Log Copilot may omit `_partition=<name>` even when mentioned in English; prepend `_partition=<name> ` if your account requires explicit partition scoping. ' +
      '\n- **Choosing `queryType` for `exp_search_logs`:** if the generated LQL contains a pipe (`|`), use `queryType: "aggregate"`; otherwise use `queryType: "raw"`. ' +
      '\n- **LQL Reference:** https://www.logicmonitor.com/support/lm-logs/logs-query-language/logs-search-cheatsheet ' +
      '\n\n**Related tools:** "exp_search_logs".',
    annotations: {
      title: '[Experimental] Translate English log query',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language English log query to translate into LogicMonitor Query Language (LQL), e.g. "Show top 10 hosts with error logs grouped by host" or "Total log size in GB per hour in default partition".',
        },
      },
      additionalProperties: false,
      required: ['query'],
    },
  },
];
