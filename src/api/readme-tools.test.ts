/**
 * Drift test: README.md tool inventory, counts, and scope docs must stay in sync
 * with declared tools and ScopeManager.
 *
 * Ensures every declared tool (official and experimental) is documented once in
 * `## Available Tools` with a non-empty description under the matching Read-Only
 * or Write Operations bucket, and that summary, collapse, and OAuth scope counts
 * match the live implementation.
 */

import { describe, it, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
  getAllDeclaredLogicMonitorTools,
  getExperimentalToolNames,
  getLogicMonitorTools,
  resolveServerTools,
} from './tools.js';
import { ScopeManager } from '../utils/core/scope-manager.js';

describe('README.md tool documentation drift guard', () => {
  const readmePath = path.resolve(process.cwd(), 'README.md');
  const readme = fs.readFileSync(readmePath, 'utf8');
  const allDeclared = getAllDeclaredLogicMonitorTools(false);
  const stableTools = getLogicMonitorTools(false, false);
  const experimentalNames = new Set(getExperimentalToolNames());
  const byName = new Map(allDeclared.map(t => [t.name, t]));

  it('lists every declared tool (official and experimental) once in "## Available Tools" with a description and matching Read-Only / Write bucket', () => {
    const startIdx = readme.indexOf('## Available Tools');
    const endIdx = readme.indexOf('### Summary');
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);

    const section = readme.slice(startIdx, endIdx);
    let currentSubheading = '';
    let currentBucket: 'read' | 'write' | null = null;
    const listed = new Set<string>();
    const problems: string[] = [];

    for (const line of section.split('\n')) {
      if (line.startsWith('### ')) {
        currentSubheading = line.slice(4).trim();
        currentBucket = null;
        continue;
      }
      if (line.startsWith('**Read-Only')) {
        currentBucket = 'read';
        continue;
      }
      if (line.startsWith('**Write Operations')) {
        currentBucket = 'write';
        continue;
      }
      if (!line.startsWith('- ') || !currentBucket) {
        continue;
      }

      const dashIdx = line.indexOf(' - ');
      const head = dashIdx >= 0 ? line.slice(0, dashIdx) : line;
      const description = dashIdx >= 0 ? line.slice(dashIdx + 3).trim() : '';
      const namesOnLine = [...head.matchAll(/`([a-z][a-z0-9_]+)`/g)].map(m => m[1]);

      if (namesOnLine.length > 0 && description.length === 0) {
        problems.push(`Missing description for bullet: ${line}`);
      }

      for (const name of namesOnLine) {
        const tool = byName.get(name);
        if (!tool) {
          problems.push(`Unknown tool listed in README: ${name}`);
          continue;
        }
        if (listed.has(name)) {
          problems.push(`Duplicate tool listed in README: ${name}`);
        }
        listed.add(name);

        const actualBucket = tool.annotations?.readOnlyHint === true ? 'read' : 'write';
        if (actualBucket !== currentBucket) {
          problems.push(`Misplaced tool "${name}": listed under ${currentBucket}, actually ${actualBucket}`);
        }

        const isExperimental = experimentalNames.has(name);
        const inExperimentalSection = currentSubheading.startsWith('Experimental Tools');
        if (isExperimental && !inExperimentalSection) {
          problems.push(`Experimental tool "${name}" must be listed under "### Experimental Tools"`);
        }
        if (!isExperimental && inExperimentalSection) {
          problems.push(`Official tool "${name}" should not be listed under "### Experimental Tools"`);
        }
      }
    }

    const missing = allDeclared.map(t => t.name).filter(name => !listed.has(name));
    expect(problems).toEqual([]);
    expect(missing).toEqual([]);
  });

  it('keeps tool summary and collapse reduction counts in sync with resolveServerTools', () => {
    const officialTotal = stableTools.length;
    const officialReadOnly = getLogicMonitorTools(true, false).length;
    const officialWrite = officialTotal - officialReadOnly;
    const expCount = experimentalNames.size;

    const fullWithExp = resolveServerTools({ readOnly: false, enableExperimentalTools: true }).tools.length;
    const roWithExp = resolveServerTools({ readOnly: true, enableExperimentalTools: true }).tools.length;

    expect(readme).toContain(`**${officialReadOnly} read-only tools**`);
    expect(readme).toContain(`**${officialWrite} write tools**`);
    expect(readme).toContain(`**${officialTotal} total official tools**`);
    expect(readme).toContain(`**${expCount} optional experimental tools**`);
    expect(readme).toContain(`resulting in **${fullWithExp}** active tools in full mode or **${roWithExp}** in read-only mode`);

    const rows: Array<[string, { readOnly: boolean; enableExperimentalTools: boolean }]> = [
      ['Full (read-write)', { readOnly: false, enableExperimentalTools: false }],
      ['Read-only', { readOnly: true, enableExperimentalTools: false }],
      ['Full + Experimental (`exp_*`)', { readOnly: false, enableExperimentalTools: true }],
      ['Read-only + Experimental (`exp_*`)', { readOnly: true, enableExperimentalTools: true }],
    ];

    for (const [label, opts] of rows) {
      const base = resolveServerTools(opts).tools.length;
      const l1 = resolveServerTools({ ...opts, collapseToolsLevel1: true }).tools.length;
      const l2 = resolveServerTools({ ...opts, collapseToolsLevel1: true, collapseToolsLevel2: true }).tools.length;
      expect(readme).toContain(`| ${label} | ${base} | ${l1} | ${l2} |`);
    }
  });

  it('keeps OAuth scope counts in sync with ScopeManager', () => {
    let readOfficial = 0;
    let readExp = 0;
    let writeCount = 0;
    let usersManageCount = 0;
    let adminCount = 0;

    for (const tool of allDeclared) {
      const scopes = ScopeManager.getToolScopes(tool.name, tool.annotations?.readOnlyHint);
      if (scopes.includes('lm:admin')) {
        adminCount++;
      } else if (scopes.includes('lm:users:manage')) {
        usersManageCount++;
      } else if (scopes.some(s => ScopeManager.isWriteScope(s))) {
        writeCount++;
      } else if (experimentalNames.has(tool.name)) {
        readExp++;
      } else {
        readOfficial++;
      }
    }

    expect(readme).toContain(`Read-only tools (${readOfficial} official + ${readExp} experimental; \`list_users\` requires \`lm:admin\`)`);
    expect(readme).toContain(`Standard write operations (${writeCount} tools)`);
    expect(readme).toContain(`roles — ${usersManageCount} tools)`);
    expect(readme).toContain(`High-risk administrative and execution operations (${adminCount} tools)`);
  });
});
