/** What is asked of Azure. Shared by the Worker and, in private mode, the browser, so both give the same graph. */
import { SKIPPED_TYPES } from './resourceTypes';
import { parseSiteId, type Scope } from './scope';
import { findSettingLinks, type AppSettingsResult, type SettingLink } from './settings';

// Fixed on purpose: the user's token must never be sent anywhere else.
const AZURE = 'https://management.azure.com';
export const RESOURCE_GRAPH_URL = `${AZURE}/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01`;
const WEB_API_VERSION = '2026-09-01';

/** Only for scopes that passed `isScope`: that check makes the name safe inside the quotes. */
const inScope = ({ resourceGroup }: Scope) => ['resources', ...(resourceGroup ? [`where resourceGroup =~ '${resourceGroup}'`] : [])];

const QUERIES = {
  resources: (scope: Scope) => [
    ...inScope(scope),
    `where type !in~ (${SKIPPED_TYPES.map((type) => `'${type}'`).join(', ')})`,
    'project id, name, type, kind, location, resourceGroup, subscriptionId, managedBy, identity, sku, tags, properties',
    'order by id asc',
  ],
  /** Resource counts by type, so the page can say what it left out. */
  summary: (scope: Scope) => [...inScope(scope), 'summarize total = count() by type', 'order by type asc'],
  /**
   * Roles held by service principals, which include managed identities. Always subscription-wide:
   * an app in one resource group often has access to resources in another.
   */
  'role-assignments': () => [
    'authorizationresources',
    "where type =~ 'microsoft.authorization/roleassignments'",
    "where properties.principalType =~ 'ServicePrincipal'",
    'project id, principalId = tostring(properties.principalId), roleId = tostring(properties.roleDefinitionId), scope = tostring(properties.scope)',
    'order by id asc',
  ],
  'role-definitions': () => [
    'authorizationresources',
    "where type =~ 'microsoft.authorization/roledefinitions'",
    'project id, name = tostring(properties.roleName)',
    'order by id asc',
  ],
};

export type QueryName = keyof typeof QUERIES;
export const QUERY_NAMES = Object.keys(QUERIES) as QueryName[];

/** The Resource Graph request body for one page of a query. */
export function queryBody(name: QueryName, scope: Scope, skipToken?: string): string {
  return JSON.stringify({
    subscriptions: [scope.subscriptionId],
    query: QUERIES[name](scope).join(' | '),
    options: { resultFormat: 'objectArray', $top: 1000, ...(skipToken && { $skipToken: skipToken }) },
  });
}

/**
 * Reads an app's settings and connection strings, which can contain secrets. Only the setting names and
 * the resources they point to are returned. Values must never be returned, stored, logged or shown.
 */
export async function readAppSettings(id: string, send: (url: string) => Promise<Response>): Promise<AppSettingsResult> {
  const app = parseSiteId(id);
  if (!app) return { id, status: 400, links: [] };
  const site = `${AZURE}/subscriptions/${app.subscriptionId}/resourceGroups/${encodeURIComponent(app.resourceGroup)}/providers/Microsoft.Web/sites/${app.name}`;

  const read = async (config: 'appsettings' | 'connectionstrings', label: string) => {
    try {
      const response = await send(`${site}/config/${config}/list?api-version=${WEB_API_VERSION}`);
      if (!response.ok) return { status: response.status, links: [] };
      const { properties } = (await response.json()) as { properties?: Record<string, unknown> };
      const links: SettingLink[] = [];
      for (const [key, entry] of Object.entries(properties ?? {})) {
        // App settings are plain strings; connection strings are { value, type }.
        const value = typeof entry === 'string' ? entry : (entry as { value?: unknown } | null)?.value;
        if (typeof value === 'string') links.push(...findSettingLinks(label, key, value));
      }
      return { status: 200, links };
    } catch {
      return { status: 502, links: [] };
    }
  };

  const [settings, connections] = await Promise.all([
    read('appsettings', 'app setting'),
    read('connectionstrings', 'connection string'),
  ]);
  return {
    id,
    status: settings.status !== 200 ? settings.status : connections.status,
    links: [...settings.links, ...connections.links],
  };
}

/** Seconds to wait after a 429, or null when Azure does not say. */
export function retryDelay(headers: Headers): number | null {
  const seconds = Number(headers.get('Retry-After'));
  if (seconds > 0) return Math.ceil(seconds);
  const reset = /^(\d+):(\d+):(\d+)/.exec(headers.get('x-ms-user-quota-resets-after') ?? '');
  return reset ? Math.max(1, Number(reset[1]) * 3600 + Number(reset[2]) * 60 + Number(reset[3])) : null;
}
