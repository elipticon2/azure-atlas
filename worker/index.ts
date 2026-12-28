import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { RESOURCE_TYPES } from '../shared/resourceTypes';
import { isScope, parseSiteId, type Scope } from '../shared/scope';
import { findSettingLinks, type AppSettingsResult, type SettingLink } from '../shared/settings';

// Fixed on purpose: the caller's token must never be sent anywhere else.
const AZURE = 'https://management.azure.com';
const RESOURCE_GRAPH_URL = `${AZURE}/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01`;
const WEB_API_VERSION = '2026-09-01';
// Two Azure calls per app keeps a request well under Cloudflare's lowest subrequest limit (50).
const MAX_APPS = 10;

const app = new Hono().basePath('/api');

app.use('*', async (c, next) => {
  const site = c.req.header('Sec-Fetch-Site');
  if (site && site !== 'same-origin') return fail(c, 403, 'CrossOrigin', 'Cross-origin requests are not allowed.');
  await next();
  c.header('Cache-Control', 'no-store');
});
app.use('*', bodyLimit({ maxSize: 64 * 1024 }));

/** One page of supported resources. The browser asks for further pages with the returned $skipToken. */
app.post('/resources', (c) => {
  const types = Object.keys(RESOURCE_TYPES).map((type) => `'${type}'`).join(', ');
  return runQuery(c, (scope) =>
    [
      'resources',
      ...groupFilter(scope),
      `where type in~ (${types})`,
      'project id, name, type, kind, location, resourceGroup, subscriptionId, managedBy, identity, sku, tags, properties',
      'order by id asc',
    ].join(' | '),
  );
});

/** Resource counts by type, so the page can say what it left out. */
app.post('/summary', (c) =>
  runQuery(c, (scope) =>
    ['resources', ...groupFilter(scope), 'summarize total = count() by type', 'order by type asc'].join(' | '),
  ),
);

/**
 * Roles held by service principals, which include managed identities. Always subscription-wide:
 * an app in one resource group often has access to resources in another.
 */
app.post('/role-assignments', (c) =>
  runQuery(c, () =>
    [
      'authorizationresources',
      "where type =~ 'microsoft.authorization/roleassignments'",
      "where properties.principalType =~ 'ServicePrincipal'",
      'project id, principalId = tostring(properties.principalId), roleId = tostring(properties.roleDefinitionId), scope = tostring(properties.scope)',
      'order by id asc',
    ].join(' | '),
  ),
);

app.post('/role-definitions', (c) =>
  runQuery(c, () =>
    [
      'authorizationresources',
      "where type =~ 'microsoft.authorization/roledefinitions'",
      'project id, name = tostring(properties.roleName)',
      'order by id asc',
    ].join(' | '),
  ),
);

/**
 * Reads app settings and connection strings, which can contain secrets. Only the setting names and
 * the resources they point to are returned. Values must never be returned or logged.
 */
app.post('/app-settings', async (c) => {
  const authorization = bearer(c);
  if (!authorization) return fail(c, 401, 'MissingToken', 'A bearer token is required.');
  const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids: unknown[] = Array.isArray(body?.ids) ? body.ids : [];
  if (ids.length === 0 || ids.length > MAX_APPS || !ids.every(parseSiteId)) {
    return fail(c, 400, 'InvalidApps', `Send between 1 and ${MAX_APPS} web app IDs.`);
  }
  const results = await Promise.all((ids as string[]).map((id) => readAppSettings(id, authorization)));
  return c.json({ results });
});

app.notFound((c) => fail(c, 404, 'NotFound', 'Unknown API route.'));
// Never echo or log the original error: it could include request details.
app.onError((_error, c) => fail(c, 500, 'Internal', 'The Atlas server hit an unexpected error.'));

function groupFilter(scope: Scope): string[] {
  return scope.resourceGroup ? [`where resourceGroup =~ '${scope.resourceGroup}'`] : [];
}

function bearer(c: Context): string | null {
  const authorization = c.req.header('Authorization');
  return authorization && /^Bearer [\w\-.~+/]+=*$/.test(authorization) ? authorization : null;
}

async function readAppSettings(id: string, authorization: string): Promise<AppSettingsResult> {
  const { subscriptionId, resourceGroup, name } = parseSiteId(id)!;
  const site = `${AZURE}/subscriptions/${subscriptionId}/resourceGroups/${encodeURIComponent(resourceGroup)}/providers/Microsoft.Web/sites/${name}`;

  const read = async (config: 'appsettings' | 'connectionstrings', label: string) => {
    try {
      const response = await fetch(`${site}/config/${config}/list?api-version=${WEB_API_VERSION}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Authorization: authorization, 'Content-Length': '0' },
      });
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

async function runQuery(c: Context, buildQuery: (scope: Scope) => string): Promise<Response> {
  const authorization = bearer(c);
  if (!authorization) return fail(c, 401, 'MissingToken', 'A bearer token is required.');
  const body: unknown = await c.req.json().catch(() => null);
  const { scope, skipToken } = (body ?? {}) as { scope?: unknown; skipToken?: unknown };
  if (!isScope(scope)) return fail(c, 400, 'InvalidScope', 'The scope must be a subscription or a resource group.');
  if (skipToken !== undefined && typeof skipToken !== 'string') {
    return fail(c, 400, 'InvalidSkipToken', 'The page token is not valid.');
  }

  let azure: Response;
  try {
    azure = await fetch(RESOURCE_GRAPH_URL, {
      method: 'POST',
      redirect: 'manual',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscriptions: [scope.subscriptionId],
        query: buildQuery(scope),
        options: { resultFormat: 'objectArray', $top: 1000, ...(skipToken && { $skipToken: skipToken }) },
      }),
    });
  } catch {
    return fail(c, 502, 'AzureUnreachable', 'Could not reach Azure Resource Manager.');
  }

  // Streamed straight through: pages can be large and the Worker has no need to parse them.
  if (azure.ok) return new Response(azure.body, { headers: { 'Content-Type': 'application/json' } });

  const payload = (await azure.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (azure.status === 429) c.header('Retry-After', String(retryDelay(azure.headers)));
  const status = azure.status >= 400 && azure.status < 600 ? azure.status : 502;
  return fail(
    c,
    status,
    payload?.error?.code ?? 'AzureError',
    payload?.error?.message ?? `Azure returned status ${azure.status}.`,
  );
}

function retryDelay(headers: Headers): number {
  const seconds = Number(headers.get('Retry-After'));
  if (seconds > 0) return Math.ceil(seconds);
  const reset = /^(\d+):(\d+):(\d+)/.exec(headers.get('x-ms-user-quota-resets-after') ?? '');
  return reset ? Math.max(1, Number(reset[1]) * 3600 + Number(reset[2]) * 60 + Number(reset[3])) : 5;
}

function fail(c: Context, status: number, code: string, message: string): Response {
  return c.json({ error: { code, message } }, status as 400);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

const site = new Hono<{ Bindings: { ASSETS: { fetch: typeof fetch } } }>();

// The page asks for an Azure token, so it must never be used over an unencrypted connection.
site.use('*', async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
    url.protocol = 'https:';
    return c.redirect(url.href, 308);
  }
  await next();
});
site.all('/api/*', (c) => app.fetch(c.req.raw));
site.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default site;
