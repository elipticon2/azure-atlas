import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../worker/index';

const scope = { subscriptionId: '11111111-2222-3333-4444-555555555555', resourceGroup: 'rg-one' };
const call = (body: unknown, headers: Record<string, string> = { Authorization: 'Bearer aaa.bbb.ccc' }, path = 'resources') =>
  app.request(`/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

afterEach(() => vi.unstubAllGlobals());

it('sends a scoped query to Azure only and passes the page through', async () => {
  const azure = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data: [], $skipToken: 'next' }));
  vi.stubGlobal('fetch', azure);
  const response = await call({ scope, skipToken: 'page2' });
  expect(await response.json()).toEqual({ data: [], $skipToken: 'next' });
  expect(response.headers.get('Cache-Control')).toBe('no-store');

  const [url, init] = azure.mock.calls[0]!;
  expect(new URL(url).host).toBe('management.azure.com');
  const sent = JSON.parse(init.body as string);
  expect(sent.subscriptions).toEqual([scope.subscriptionId]);
  expect(sent.query).toContain("where resourceGroup =~ 'rg-one'");
  expect(sent.query).toContain("where type !in~ ('microsoft.compute/virtualmachines/extensions'");
  expect(sent.options.$skipToken).toBe('page2');
});

it.each([
  ['no token', { scope }, {}, 401],
  ['bad scope', { scope: { ...scope, resourceGroup: "a' | b" } }, undefined, 400],
  ['no body', null, undefined, 400],
  ['another site', { scope }, { Authorization: 'Bearer a', 'Sec-Fetch-Site': 'cross-site' }, 403],
])('refuses %s without calling Azure', async (_name, body, headers, status) => {
  const azure = vi.fn();
  vi.stubGlobal('fetch', azure);
  expect((await call(body, headers as Record<string, string> | undefined)).status).toBe(status);
  expect(azure).not.toHaveBeenCalled();
});

it('relays throttling with a delay', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 429, headers: { 'x-ms-user-quota-resets-after': '00:00:07' } }));
  const response = await call({ scope });
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('7');
});

describe('app settings', () => {
  const app1 = `/subscriptions/${scope.subscriptionId}/resourceGroups/rg-one/providers/Microsoft.Web/sites/app1`;

  it('returns where settings point but never their values', async () => {
    const azure = vi.fn(async (url: string) =>
      Response.json({
        properties: url.includes('/appsettings/')
          ? { STORE: 'DefaultEndpointsProtocol=https;AccountName=stone;AccountKey=hunter2==;EndpointSuffix=core.windows.net', API_KEY: 'hunter2' }
          : { Db: { type: 'SQLAzure', value: 'Server=tcp:sql1.database.windows.net,1433;Initial Catalog=orders;User ID=admin1;Password=hunter2;' } },
      }),
    );
    vi.stubGlobal('fetch', azure);
    const text = await (await call({ ids: [app1] }, undefined, 'app-settings')).text();
    expect(text).not.toMatch(/hunter2|admin1|API_KEY/);
    expect(JSON.parse(text).results).toEqual([
      {
        id: app1,
        status: 200,
        links: [
          { setting: 'app setting STORE', type: 'microsoft.storage/storageaccounts', name: 'stone' },
          { setting: 'connection string Db', type: 'microsoft.sql/servers', name: 'sql1', database: 'orders' },
        ],
      },
    ]);
    for (const [url] of azure.mock.calls) expect(new URL(url).host).toBe('management.azure.com');
  });

  it('reports a refusal per app', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 403 }));
    const response = await call({ ids: [app1] }, undefined, 'app-settings');
    expect(await response.json()).toEqual({ results: [{ id: app1, status: 403, links: [] }] });
  });

  it.each([
    [[]],
    [Array(11).fill(app1)],
    [[`${app1}/../../x`]],
    [[`${app1}?x=1`]],
    [[app1.replace('rg-one', '..')]],
    [[app1.replace('Microsoft.Web/sites', 'Microsoft.KeyVault/vaults')]],
    [[7]],
  ])('refuses %j', async (ids) => {
    const azure = vi.fn();
    vi.stubGlobal('fetch', azure);
    expect((await call({ ids }, undefined, 'app-settings')).status).toBe(400);
    expect(azure).not.toHaveBeenCalled();
  });
});

it('sends unencrypted visitors to https, for the page and the API', async () => {
  const azure = vi.fn();
  vi.stubGlobal('fetch', azure);
  for (const path of ['/', '/api/resources']) {
    const response = await app.request(`http://atlas.example.com${path}`, { method: path === '/' ? 'GET' : 'POST' });
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe(`https://atlas.example.com${path}`);
  }
  expect(azure).not.toHaveBeenCalled();
});
