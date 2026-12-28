import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { queryBody, QUERY_NAMES, readAppSettings, RESOURCE_GRAPH_URL, retryDelay, type QueryName } from '../shared/azureApi';
import { isScope, parseSiteId } from '../shared/scope';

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

/** One page of a query. The browser asks for further pages with the returned $skipToken. */
for (const name of QUERY_NAMES) app.post(`/${name}`, (c) => runQuery(c, name));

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
  const send = (url: string) =>
    fetch(url, { method: 'POST', redirect: 'manual', headers: { Authorization: authorization, 'Content-Length': '0' } });
  const results = await Promise.all((ids as string[]).map((id) => readAppSettings(id, send)));
  return c.json({ results });
});

app.notFound((c) => fail(c, 404, 'NotFound', 'Unknown API route.'));
// Never echo or log the original error: it could include request details.
app.onError((_error, c) => fail(c, 500, 'Internal', 'The Atlas server hit an unexpected error.'));

function bearer(c: Context): string | null {
  const authorization = c.req.header('Authorization');
  return authorization && /^Bearer [\w\-.~+/]+=*$/.test(authorization) ? authorization : null;
}

async function runQuery(c: Context, name: QueryName): Promise<Response> {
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
      body: queryBody(name, scope, skipToken),
    });
  } catch {
    return fail(c, 502, 'AzureUnreachable', 'Could not reach Azure Resource Manager.');
  }

  // Streamed straight through: pages can be large and the Worker has no need to parse them.
  if (azure.ok) return new Response(azure.body, { headers: { 'Content-Type': 'application/json' } });

  const payload = (await azure.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (azure.status === 429) c.header('Retry-After', String(retryDelay(azure.headers) ?? 5));
  const status = azure.status >= 400 && azure.status < 600 ? azure.status : 502;
  return fail(
    c,
    status,
    payload?.error?.code ?? 'AzureError',
    payload?.error?.message ?? `Azure returned status ${azure.status}.`,
  );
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
