/**
 * Drift test: README.md tool inventory must stay in sync with declared tools.
 *
 * Ensures every declared tool is documented in README.md and that every official
 * tool in `## Available Tools` is placed under the matching Read-Only or Write
 * Operations bucket.
 */

import { describe, it, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { getAllDeclaredLogicMonitorTools, getLogicMonitorTools } from './tools.js';

describe('README.md tool documentation drift guard', () => {
  const readmePath = path.resolve(process.cwd(), 'README.md');
  const readme = fs.readFileSync(readmePath, 'utf8');
  const allDeclared = getAllDeclaredLogicMonitorTools(false);
  const stableTools = getLogicMonitorTools(false, false);
  const byName = new Map(allDeclared.map(t => [t.name, t]));

  it('mentions every declared tool (official and experimental) in README.md', () => {
    const mentioned = new Set([...readme.matchAll(/`([a-z][a-z0-9_]+)`/g)].map(m => m[1]));
    const missing = allDeclared.map(t => t.name).filter(name => !mentioned.has(name));
    expect(missing).toEqual([]);
  });

  it('lists every official tool in "## Available Tools" under the correct Read-Only / Write bucket', () => {
    const startIdx = readme.indexOf('## Available Tools');
    const endIdx = readme.indexOf('### Summary');
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);

    const section = readme.slice(startIdx, endIdx);
    let currentBucket: 'read' | 'write' | null = null;
    const listed = new Set<string>();
    const problems: string[] = [];

    for (const line of section.split('\n')) {
      if (line.startsWith('**Read-Only')) {
        currentBucket = 'read';
        continue;
      }
      if (line.startsWith('**Write Operations')) {
        currentBucket = 'write';
        continue;
      }
      if (line.startsWith('### ')) {
        currentBucket = null;
        continue;
      }
      if (!line.startsWith('- ') || !currentBucket) {
        continue;
      }

      const head = line.split(' - ')[0];
      for (const match of head.matchAll(/`([a-z][a-z0-9_]+)`/g)) {
        const name = match[1];
        const tool = byName.get(name);
        if (!tool) {
          problems.push(`Unknown tool listed in README: ${name}`);
          continue;
        }
        listed.add(name);
        const actualBucket = tool.annotations?.readOnlyHint === true ? 'read' : 'write';
        if (actualBucket !== currentBucket) {
          problems.push(`Misplaced tool "${name}": listed under ${currentBucket}, actually ${actualBucket}`);
        }
      }
    }

    const missingOfficial = stableTools.map(t => t.name).filter(name => !listed.has(name));
    expect(problems).toEqual([]);
    expect(missingOfficial).toEqual([]);
  });
});
