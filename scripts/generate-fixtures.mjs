#!/usr/bin/env node
/**
 * Generate src/api/fixtures.ts from the LogicMonitor (LM) OpenAPI v3 (default)
 * or Swagger v3 spec.
 *
 * Produces one realistic example object per curated resource model, populated
 * with schema-accurate field names and type-appropriate placeholder values
 * (ids, epoch timestamps, enum members, etc.). These fixtures back the test
 * mocks so unit tests assert against payloads shaped like the real API instead
 * of ad-hoc inline objects.
 *
 * The model set is kept in lock-step with `field-schemas` so the drift test can
 * validate every fixture field against the official API model.
 *
 * Usage:
 *   node scripts/generate-fixtures.mjs                          # default: spec/lm-openapi-v3.json
 *   node scripts/generate-fixtures.mjs --spec-type openapi      # explicit OpenAPI (spec/lm-openapi-v3.json)
 *   node scripts/generate-fixtures.mjs --spec-type swagger      # Swagger 2.0 (spec/lm-swagger-v3.json)
 *   node scripts/generate-fixtures.mjs --swagger                # shorthand for --spec-type swagger
 *   node scripts/generate-fixtures.mjs --spec path/to/spec.json # explicit spec file (auto-detects OpenAPI/Swagger)
 *   node scripts/generate-fixtures.mjs path/to/spec.json        # positional spec file (auto-detects OpenAPI/Swagger)
 *
 * Environment variables:
 *   LM_SPEC_TYPE=openapi|swagger  (default: openapi)
 *   LM_SPEC_PATH=path/to/spec.json
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SWAGGER_URL =
  'https://www.logicmonitor.com/swagger-ui-master/api-v3/dist/swagger.json';

// Model name -> the canonical GET endpoint whose 200 response defines the shape.
// Mirrors scripts/generate-field-schemas.mjs so fixtures and field-schemas agree.
const SCHEMA_ENDPOINTS = {
  Device: '/device/devices',
  DeviceGroup: '/device/groups',
  Alert: '/alert/alerts',
  Dashboard: '/dashboard/dashboards',
  DashboardGroup: '/dashboard/groups',
  Widget: '/dashboard/widgets',
  Website: '/website/websites',
  WebsiteGroup: '/website/groups',
  Collector: '/setting/collector/collectors',
  CollectorGroup: '/setting/collector/groups',
  Admin: '/setting/admins',
  Role: '/setting/roles',
  DataSource: '/setting/datasources',
  EventSource: '/setting/eventsources',
  ConfigSource: '/setting/configsources',
  SDT: '/sdt/sdts',
  OpsNote: '/setting/opsnotes',
  Report: '/report/reports',
  RecipientGroup: '/setting/recipientgroups',
  AlertRule: '/setting/alert/rules',
  EscalationChain: '/setting/alert/chains',
  // OpenAPI v3 additions (not present in legacy Swagger 2.0 spec)
  ServiceInsightsRule: '/serviceinsights/rules/{id}',
  AnsibleIntegration: '/setting/integrations/ansible/{id}',
  HostActionTool: '/setting/actiontools/{hostID}',
  Tenant: '/tenants',
  TenantRegistration: '/setting/tenants/registrations/{id}',
};

const OPENAPI_ONLY_SCHEMAS = new Set([
  'ServiceInsightsRule',
  'AnsibleIntegration',
  'HostActionTool',
  'Tenant',
  'TenantRegistration',
]);

function parseCliArgs(argv) {
  let specType = (process.env.LM_SPEC_TYPE || 'openapi').trim().toLowerCase();
  let specPath = process.env.LM_SPEC_PATH?.trim() || undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--swagger') {
      specType = 'swagger';
    } else if (arg === '--openapi') {
      specType = 'openapi';
    } else if (arg === '--spec-type') {
      specType = (argv[++i] || '').trim().toLowerCase();
    } else if (arg.startsWith('--spec-type=')) {
      specType = arg.slice('--spec-type='.length).trim().toLowerCase();
    } else if (arg === '--spec') {
      specPath = argv[++i];
    } else if (arg.startsWith('--spec=')) {
      specPath = arg.slice('--spec='.length);
    } else if (!arg.startsWith('-')) {
      specPath = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (specType !== 'openapi' && specType !== 'swagger') {
    throw new Error(`Invalid spec type "${specType}". Supported values: openapi, swagger`);
  }

  return { specType, specPath };
}

async function loadSpec() {
  const here = dirname(fileURLToPath(import.meta.url));
  const pinnedOpenApi = join(here, '..', 'spec', 'lm-openapi-v3.json');
  const pinnedSwagger = join(here, '..', 'spec', 'lm-swagger-v3.json');
  const { specType, specPath } = parseCliArgs(process.argv.slice(2));

  if (specPath) {
    if (!existsSync(specPath)) {
      throw new Error(`Spec file not found: ${specPath}`);
    }
    // eslint-disable-next-line no-console
    console.error(`Loading spec from ${specPath} ...`);
    const spec = JSON.parse(readFileSync(specPath, 'utf8'));
    const detectedType = spec.openapi ? 'OpenAPI' : 'Swagger';
    return { spec, sourceLabel: `LogicMonitor ${detectedType} v3 spec` };
  }

  if (specType === 'openapi') {
    if (!existsSync(pinnedOpenApi)) {
      throw new Error(`Pinned OpenAPI spec not found: ${pinnedOpenApi}`);
    }
    // eslint-disable-next-line no-console
    console.error(`Loading pinned OpenAPI spec from ${pinnedOpenApi} ...`);
    return {
      spec: JSON.parse(readFileSync(pinnedOpenApi, 'utf8')),
      sourceLabel: 'LogicMonitor OpenAPI v3 spec',
    };
  }

  if (existsSync(pinnedSwagger)) {
    // eslint-disable-next-line no-console
    console.error(`Loading pinned Swagger spec from ${pinnedSwagger} ...`);
    return {
      spec: JSON.parse(readFileSync(pinnedSwagger, 'utf8')),
      sourceLabel: 'LogicMonitor Swagger v3 spec',
    };
  }

  // eslint-disable-next-line no-console
  console.error(`Downloading Swagger spec from ${SWAGGER_URL} ...`);
  const res = await fetch(SWAGGER_URL);
  if (!res.ok) {
    throw new Error(`Failed to download swagger: ${res.status} ${res.statusText}`);
  }
  return {
    spec: await res.json(),
    sourceLabel: 'LogicMonitor Swagger v3 spec',
  };
}

function getSchemaDefinitions(spec) {
  return spec.components?.schemas || spec.definitions || {};
}

function get200ResponseSchema(op) {
  const resp200 = op.responses?.['200'];
  if (!resp200) return undefined;
  // Swagger 2.0
  if (resp200.schema) return resp200.schema;
  // OpenAPI 3.x
  if (resp200.content && typeof resp200.content === 'object') {
    const media =
      resp200.content['application/json'] ||
      resp200.content['application/version3+json'] ||
      Object.values(resp200.content)[0];
    return media?.schema;
  }
  return undefined;
}

function collectProperties(defs, schema, seen = new Set()) {
  if (!schema || typeof schema !== 'object') {
    return {};
  }

  if (schema.$ref) {
    const refName = schema.$ref.split('/').pop();
    if (!refName || seen.has(refName)) {
      return {};
    }
    const nextSeen = new Set(seen);
    nextSeen.add(refName);
    return collectProperties(defs, defs[refName], nextSeen);
  }

  let props = { ...(schema.properties || {}) };
  if (Array.isArray(schema.allOf)) {
    for (const subSchema of schema.allOf) {
      props = { ...props, ...collectProperties(defs, subSchema, new Set(seen)) };
    }
  }
  return props;
}

/** Resolve the response model properties (unwrapping list pagination envelopes). */
function responseModelProperties(spec, path) {
  const defs = getSchemaDefinitions(spec);
  const op = spec.paths?.[path]?.get;
  if (!op) throw new Error(`No GET operation for ${path}`);
  const schema = get200ResponseSchema(op);
  if (!schema) throw new Error(`No 200 schema for GET ${path}`);

  const props = collectProperties(defs, schema);
  if (props.items && props.items.type === 'array' && props.items.items) {
    return collectProperties(defs, props.items.items);
  }
  return props;
}

/** Heuristics: does this property name look like an id / a timestamp? */
const isIdName = (name) => /(^id$|Id$|Ids$)/.test(name);
const isEpochName = (name) =>
  /(time|date|epoch|^on$|On$|At$|createdOn|updatedOn|startEpoch|endEpoch)/i.test(name);

/**
 * Build a type-appropriate placeholder value for a single property.
 * Depth-limited and ref-cycle aware to keep fixtures small and acyclic.
 */
function sampleValue(prop, name, defs, depth, seen) {
  if (!prop || typeof prop !== 'object') return null;

  if (prop.$ref) {
    const refName = prop.$ref.split('/').pop();
    if (seen.has(refName) || depth <= 0) return {};
    const target = defs[refName];
    if (!target) return {};
    return sampleObject(collectProperties(defs, target, new Set([...seen, refName])), defs, depth - 1, new Set([...seen, refName]));
  }

  if (Array.isArray(prop.allOf) && prop.allOf.length > 0) {
    if (depth <= 0) return {};
    return sampleObject(collectProperties(defs, prop, seen), defs, depth - 1, seen);
  }

  if (prop.example !== undefined) return prop.example;
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return prop.enum[0];

  switch (prop.type) {
    case 'integer':
    case 'number': {
      if (isEpochName(name)) return 1700000000; // 2023-11-14T22:13:20Z (epoch s)
      if (isIdName(name)) return 1;
      return 0;
    }
    case 'boolean':
      return false;
    case 'string': {
      if (prop.format === 'date-time') return '2024-01-01T00:00:00Z';
      if (name === 'name') return 'sample-name';
      if (name === 'displayName') return 'Sample Display Name';
      if (name === 'description') return 'Sample description';
      return `sample-${name}`;
    }
    case 'array': {
      if (depth <= 0) return [];
      const items = prop.items;
      if (!items) return [];
      const element = sampleValue(items, name, defs, depth - 1, seen);
      return element === null ? [] : [element];
    }
    case 'object':
      if (prop.properties && depth > 0) {
        return sampleObject(prop.properties, defs, depth - 1, seen);
      }
      return {};
    default:
      if (prop.properties && depth > 0) {
        return sampleObject(prop.properties, defs, depth - 1, seen);
      }
      return null;
  }
}

/** Build a sample object from a resolved property map. */
function sampleObject(props, defs, depth, seen) {
  const out = {};
  for (const [name, prop] of Object.entries(props || {})) {
    out[name] = sampleValue(prop, name, defs, depth, seen);
  }
  return out;
}

/** Stable, sorted-key serialization so regeneration produces minimal diffs. */
function serialize(value, indent) {
  const pad = '  '.repeat(indent);
  const padInner = '  '.repeat(indent + 1);
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((v) => `${padInner}${serialize(v, indent + 1)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    if (keys.length === 0) return '{}';
    const entries = keys.map(
      (k) => `${padInner}${JSON.stringify(k)}: ${serialize(value[k], indent + 1)}`,
    );
    return `{\n${entries.join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(value);
}

async function main() {
  const { spec, sourceLabel } = await loadSpec();
  const defs = getSchemaDefinitions(spec);

  const fixtures = {};
  for (const [model, path] of Object.entries(SCHEMA_ENDPOINTS)) {
    if (!spec.paths?.[path]?.get && OPENAPI_ONLY_SCHEMAS.has(model)) {
      continue;
    }
    const props = responseModelProperties(spec, path);
    fixtures[model] = sampleObject(props, defs, 2, new Set());
  }

  const body = Object.keys(fixtures)
    .sort()
    .map((model) => `  ${model}: ${serialize(fixtures[model], 1)},`)
    .join('\n');

  const out = `/* eslint-disable */
/**
 * AUTO-GENERATED FILE — do not edit by hand.
 *
 * Generated by scripts/generate-fixtures.mjs from the ${sourceLabel}.
 * Run \`npm run generate:fixtures\` to regenerate after API changes.
 *
 * Each entry is a single, schema-accurate example object for an LM resource
 * model, used by the test mocks (see fixtures-helpers.ts) so unit tests assert
 * against payloads shaped like the real API. Values are deterministic
 * placeholders (ids = 1, epoch timestamps = 1700000000, enums = first member).
 */

/** Model name -> a canonical example object with real API field names. */
export const LM_FIXTURES = {
${body}
} as const;

/** Union of available fixture model names. */
export type LMFixtureModel = keyof typeof LM_FIXTURES;
`;

  const here = dirname(fileURLToPath(import.meta.url));
  const target = join(here, '..', 'src', 'api', 'fixtures.ts');
  writeFileSync(target, out, 'utf8');
  // eslint-disable-next-line no-console
  console.error(`Wrote ${target} (${Object.keys(fixtures).length} model fixtures from ${sourceLabel})`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
