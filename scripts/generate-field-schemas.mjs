#!/usr/bin/env node
/**
 * Generate src/api/field-schemas.ts from the LogicMonitor OpenAPI v3 (default)
 * or Swagger v3 spec.
 *
 * The generated module powers strict `fields` validation: each mapped tool is
 * associated with an API response model, and the list of valid field names is
 * extracted directly from that model's properties. This keeps the allow-lists in
 * lock-step with the official API and prevents silent data loss from typo'd field
 * names.
 *
 * Usage:
 *   node scripts/generate-field-schemas.mjs                          # default: spec/lm-openapi-v3.json
 *   node scripts/generate-field-schemas.mjs --spec-type openapi      # explicit OpenAPI (spec/lm-openapi-v3.json)
 *   node scripts/generate-field-schemas.mjs --spec-type swagger      # Swagger 2.0 (spec/lm-swagger-v3.json)
 *   node scripts/generate-field-schemas.mjs --swagger                # shorthand for --spec-type swagger
 *   node scripts/generate-field-schemas.mjs --spec path/to/spec.json # explicit spec file (auto-detects OpenAPI/Swagger)
 *   node scripts/generate-field-schemas.mjs path/to/spec.json        # positional spec file (auto-detects OpenAPI/Swagger)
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

// Schema name -> the canonical GET endpoint whose response model defines the fields.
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

// Schemas whose endpoints only exist in the OpenAPI v3 spec; skipped when
// generating from the older Swagger 2.0 spec via `--spec-type swagger`.
const OPENAPI_ONLY_SCHEMAS = new Set([
  'ServiceInsightsRule',
  'AnsibleIntegration',
  'HostActionTool',
  'Tenant',
  'TenantRegistration',
]);

// Tool name -> schema. Only the canonical list/get tools whose endpoint is exactly
// the schema endpoint above are mapped, so validation never falsely rejects a field.
const TOOL_SCHEMA = {
  list_resources: 'Device',
  get_resource: 'Device',
  list_resource_groups: 'DeviceGroup',
  get_resource_group: 'DeviceGroup',
  list_alerts: 'Alert',
  get_alert: 'Alert',
  list_dashboards: 'Dashboard',
  get_dashboard: 'Dashboard',
  list_dashboard_groups: 'DashboardGroup',
  get_dashboard_group: 'DashboardGroup',
  list_widgets: 'Widget',
  get_widget: 'Widget',
  list_websites: 'Website',
  get_website: 'Website',
  list_website_groups: 'WebsiteGroup',
  get_website_group: 'WebsiteGroup',
  list_collectors: 'Collector',
  get_collector: 'Collector',
  list_collector_groups: 'CollectorGroup',
  get_collector_group: 'CollectorGroup',
  list_users: 'Admin',
  get_user: 'Admin',
  list_roles: 'Role',
  get_role: 'Role',
  list_datasources: 'DataSource',
  get_datasource: 'DataSource',
  list_eventsources: 'EventSource',
  get_eventsource: 'EventSource',
  list_configsources: 'ConfigSource',
  get_configsource: 'ConfigSource',
  list_sdts: 'SDT',
  get_sdt: 'SDT',
  list_opsnotes: 'OpsNote',
  get_opsnote: 'OpsNote',
  list_reports: 'Report',
  get_report: 'Report',
  list_recipient_groups: 'RecipientGroup',
  get_recipient_group: 'RecipientGroup',
  list_alert_rules: 'AlertRule',
  get_alert_rule: 'AlertRule',
  list_escalation_chains: 'EscalationChain',
  get_escalation_chain: 'EscalationChain',
  list_service_insights_rules: 'ServiceInsightsRule',
  get_service_insights_rule: 'ServiceInsightsRule',
  get_ansible_integration: 'AnsibleIntegration',
  list_resource_action_tools: 'HostActionTool',
  list_tenants: 'Tenant',
  get_tenant_registration: 'TenantRegistration',
};

function parseCliArgs(argv) {
  let specType = (process.env.LM_SPEC_TYPE || 'openapi').toLowerCase();
  let specPath = process.env.LM_SPEC_PATH || undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--swagger') {
      specType = 'swagger';
    } else if (arg === '--openapi') {
      specType = 'openapi';
    } else if (arg === '--spec-type' && argv[i + 1]) {
      specType = argv[++i].toLowerCase();
    } else if (arg.startsWith('--spec-type=')) {
      specType = arg.slice('--spec-type='.length).toLowerCase();
    } else if (arg === '--spec' && argv[i + 1]) {
      specPath = argv[++i];
    } else if (arg.startsWith('--spec=')) {
      specPath = arg.slice('--spec='.length);
    } else if (!arg.startsWith('-') && !specPath) {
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

function entityFields(spec, path) {
  const defs = getSchemaDefinitions(spec);
  const op = spec.paths?.[path]?.get;
  if (!op) throw new Error(`No GET operation for ${path}`);
  const schema = get200ResponseSchema(op);
  if (!schema) throw new Error(`No 200 schema for GET ${path}`);

  let props = collectProperties(defs, schema);
  // Unwrap pagination response: { ..., items: [ { $ref: Model } ] }
  if (props.items && props.items.type === 'array' && props.items.items) {
    props = collectProperties(defs, props.items.items);
  }
  return Object.keys(props).sort();
}

async function main() {
  const { spec, sourceLabel } = await loadSpec();
  const isOpenApi = Boolean(spec.openapi);

  const fieldSchemas = {};
  for (const [schema, path] of Object.entries(SCHEMA_ENDPOINTS)) {
    if (!isOpenApi && OPENAPI_ONLY_SCHEMAS.has(schema) && !spec.paths?.[path]?.get) {
      continue;
    }
    fieldSchemas[schema] = entityFields(spec, path);
  }

  const activeToolSchema = Object.fromEntries(
    Object.entries(TOOL_SCHEMA).filter(([, schema]) => schema in fieldSchemas),
  );

  const fieldSchemasBody = Object.entries(fieldSchemas)
    .map(([schema, fields]) => `  ${schema}: [${fields.map((f) => `'${f}'`).join(', ')}],`)
    .join('\n');

  const toolSchemaBody = Object.entries(activeToolSchema)
    .map(([tool, schema]) => `  ${tool}: '${schema}',`)
    .join('\n');

  const out = `/**
 * AUTO-GENERATED FILE — do not edit by hand.
 *
 * Generated by scripts/generate-field-schemas.mjs from the ${sourceLabel}.
 * Run \`npm run generate:field-schemas\` to regenerate after API changes.
 *
 * Maps tools to their API response model and the set of valid \`fields\` names,
 * enabling strict validation of the optional \`fields\` parameter.
 */

/** Schema name -> the complete set of valid field names from the API model. */
export const FIELD_SCHEMAS: Record<string, readonly string[]> = {
${fieldSchemasBody}
};

/** Tool name -> the schema in FIELD_SCHEMAS used to validate its \`fields\` parameter. */
export const TOOL_FIELD_SCHEMA: Record<string, string> = {
${toolSchemaBody}
};
`;

  const here = dirname(fileURLToPath(import.meta.url));
  const target = join(here, '..', 'src', 'api', 'field-schemas.ts');
  writeFileSync(target, out, 'utf8');
  // eslint-disable-next-line no-console
  console.error(
    `Wrote ${target} (${Object.keys(fieldSchemas).length} schemas, ${Object.keys(activeToolSchema).length} tools)`,
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
