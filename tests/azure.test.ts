import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AzureError, loadScope } from '../src/azure';

const scope = { subscriptionId: '11111111-2222-3333-4444-555555555555', resourceGroup: 'rg-one' };
const site = (name: string) => `/subscriptions/${scope.subscriptionId}/resourceGroups/rg-one/providers/Microsoft.Web/sites/${name}`;
const app = (id: string) => ({ id, name: 'app', type: 'microsoft.web/sites' });

interface Sent {
  url: string;
  init: RequestInit;
  query: string;
  options: Record<string, unknown>;
}
let sent: Sent[];

/** Answers resource queries with `resources`, other queries with nothing, and settings with `settings`. */
function azure(resources: (request: Sent, call: number) => Response, settings: (url: string) => Response = () => Response.json({})) {
  let calls = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const { query = '', options = {} } = init.body ? JSON.parse(init.body as string) : {};
    const request = { url, init, query, options };
    sent.push(request);
    if (url.includes('/config/')) return settings(url);
    return query.includes('project id, name, type') ? resources(request, calls++) : Response.json({ data: [] });
  });
}
const load = (readSettings = false, controller = new AbortController(), privateMode = true) =>
  loadScope(scope, 'aaa.bbb.ccc', { readSettings, privateMode }, controller.signal, () => undefined);

beforeEach(() => {
  sent = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('queries the scope, follows pages, and sends the token to Azure only', async () => {
  azure((_request, call) => Response.json(call === 0 ? { data: [app(site('a'))], $skipToken: 'page2' } : { data: [app(site('b'))] }));
  const { resources, truncated } = await load();
  expect(resources.map(({ id }) => id)).toEqual([site('a'), site('b')]);
  expect(truncated).toBe(false);

  expect(sent[0]!.query).toContain("where resourceGroup =~ 'rg-one'");
  expect(sent[0]!.query).toContain("where type !in~ ('microsoft.compute/virtualmachines/extensions'");
  expect(sent[1]!.options.$skipToken).toBe('page2');
  expect(sent.length).toBeGreaterThan(2);
  for (const { url, init } of sent) {
    expect(new URL(url).origin).toBe('https://management.azure.com');
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: 'Bearer aaa.bbb.ccc' } });
  }
  // Settings were not asked for, so they are not read.
  expect(sent.some(({ url }) => url.includes('/config/'))).toBe(false);
});

it('waits and tries again when Azure is busy, even if it does not say for how long', async () => {
  vi.useFakeTimers();
  azure((_request, call) => (call === 0 ? new Response('{}', { status: 429 }) : Response.json({ data: [] })));
  const loading = load();
  await vi.advanceTimersByTimeAsync(4900);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(200);
  expect((await loading).resources).toEqual([]);
});

it.each([
  [401, /rejected the token\. Nope/],
  [403, /cannot read that scope\. Nope/],
  [500, /failed \(500\)\. Nope/],
])('explains status %i', async (status, message) => {
  azure(() => Response.json({ error: { message: 'Nope' } }, { status }));
  const error = await load().catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(AzureError);
  expect(error).toMatchObject({ status, message: expect.stringMatching(message) });
});

it('explains when Azure cannot be reached, but not when the user cancels', async () => {
  const controller = new AbortController();
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  await expect(load(false, controller)).rejects.toThrow(/Could not reach Azure/);
  controller.abort();
  await expect(load(false, controller)).rejects.toMatchObject({ name: 'AbortError' });
});

describe('app settings', () => {
  it('keeps where settings point but never their values', async () => {
    azure(
      () => Response.json({ data: [app(site('app1'))] }),
      (url) =>
        Response.json({
          properties: url.includes('/appsettings/')
            ? { STORE: 'DefaultEndpointsProtocol=https;AccountName=stone;AccountKey=hunter2==;EndpointSuffix=core.windows.net', API_KEY: 'hunter2' }
            : { Db: { type: 'SQLAzure', value: 'Server=tcp:sql1.database.windows.net,1433;Initial Catalog=orders;User ID=admin1;Password=hunter2;' } },
        }),
    );
    const result = await load(true);
    expect(JSON.stringify(result)).not.toMatch(/hunter2|admin1|API_KEY/);
    expect(result.warnings).toEqual([]);
    expect(result.hints.settings).toEqual([
      {
        id: site('app1'),
        status: 200,
        links: [
          { setting: 'app setting STORE', type: 'microsoft.storage/storageaccounts', name: 'stone' },
          { setting: 'connection string Db', type: 'microsoft.sql/servers', name: 'sql1', database: 'orders' },
        ],
      },
    ]);
    for (const { url } of sent) expect(new URL(url).origin).toBe('https://management.azure.com');
  });

  it('warns about apps that refuse, and still loads the graph', async () => {
    azure(
      () => Response.json({ data: [app(site('app1')), app(site('app2'))] }),
      (url) => (url.includes('app1') ? new Response('{}', { status: 403 }) : Response.json({ properties: {} })),
    );
    const { resources, warnings } = await load(true);
    expect(resources).toHaveLength(2);
    expect(warnings).toEqual([expect.stringContaining('settings of 1 of 2 apps could not be read')]);
  });

  it.each([`${site('app1')}/../../x`, `${site('app1')}?x=1`, site('app1').replace('rg-one', '..')])('does not call Azure for %s', async (id) => {
    azure(() => Response.json({ data: [app(id)] }));
    await load(true);
    expect(sent.some(({ url }) => url.includes('/config/'))).toBe(false);
  });
});

it('goes only through the Worker when private mode is off', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    if (url === '/api/app-settings') return Response.json({ results: [{ id: site('app1'), status: 200, links: [] }] });
    return Response.json({ data: url === '/api/resources' ? [app(site('app1'))] : [] });
  });
  const { resources, hints } = await load(true, undefined, false);
  expect(resources).toHaveLength(1);
  expect(hints.settings).toHaveLength(1);
  expect(urls.sort()).toEqual(['/api/app-settings', '/api/resources', '/api/role-assignments', '/api/summary']);
});

it('does not fall back to the Worker when a direct call fails', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    throw new TypeError('Failed to fetch');
  });
  await expect(load()).rejects.toThrow(/Could not reach Azure from this browser/);
  expect(urls.map((url) => new URL(url).origin)).toEqual(['https://management.azure.com']);
});

it('lets the deployed page contact its Worker and Azure, and nothing else', () => {
  expect(readFileSync('public/_headers', 'utf8')).toContain("connect-src 'self' https://management.azure.com;");
});
