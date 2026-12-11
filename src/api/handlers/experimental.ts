/**
 * Experimental LogicMonitor (LM) MCP tool handlers.
 *
 * Only invoked when `enableExperimentalTools: true` is configured on
 * `LogicMonitorHandlers`.
 */

import { ToolHandlerMap, ToolHandlerContext } from './shared.js';

export const experimentalToolHandlers: ToolHandlerMap = {
  'exp_search_logs': async ({ client, args, progressCallback }: ToolHandlerContext): Promise<any> => {
    return await client.searchLogs(
      {
        query: args.query,
        startAtMS: args.startAtMS,
        endAtMS: args.endAtMS,
        queryType: args.queryType,
        perPageCount: args.perPageCount,
        isAsync: args.isAsync,
        waitForCompletion: args.waitForCompletion,
        pollIntervalMs: args.pollIntervalMs,
        maxPollAttempts: args.maxPollAttempts,
        queryId: args.queryId,
        cursor: args.cursor,
        fields: args.fields,
        allowSearchUpToPartitionLimit: args.allowSearchUpToPartitionLimit,
      },
      progressCallback,
    );
  },

  'exp_translate_log_query': async ({ client, args }: ToolHandlerContext): Promise<any> => {
    return await client.translateLogQuery({
      query: args.query,
    });
  },
};
