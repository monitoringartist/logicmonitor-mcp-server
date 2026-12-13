#!/usr/bin/env node
/**
 * Download the LogicMonitor REST API v3 Swagger specification and print the
 * formatted JSON to stdout so it can be redirected into spec/lm-swagger-v3.json.
 *
 * Usage:
 *   npm run swagger:update
 *   node scripts/update-swagger.mjs > spec/lm-swagger-v3.json
 */

const SWAGGER_URL =
  'https://www.logicmonitor.com/swagger-ui-master/api-v3/dist/swagger.json';

async function main() {
  console.error(`Downloading LogicMonitor Swagger v3 spec from ${SWAGGER_URL} ...`);
  const res = await fetch(SWAGGER_URL, {
    headers: {
      'User-Agent': 'LogicMonitor-MCP-Server/1.0',
      'Accept': 'application/json',
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to download swagger: ${res.status} ${res.statusText}`);
  }

  const text = await res.text();
  const parsed = JSON.parse(text);

  if (!parsed || typeof parsed !== 'object' || typeof parsed.paths !== 'object') {
    throw new Error('Downloaded payload does not look like a valid Swagger/OpenAPI specification.');
  }

  const pathCount = Object.keys(parsed.paths || {}).length;
  const defCount = Object.keys(parsed.definitions || parsed.components?.schemas || {}).length;
  process.stdout.write(`${JSON.stringify(parsed, null, 2)}\n`);
  console.error(
    `Downloaded Swagger spec (swagger=${parsed.swagger}, version=${parsed.info?.version}, paths=${pathCount}, definitions=${defCount})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
