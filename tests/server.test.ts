import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { createApp, httpsAddress } from '../server/app';

const folder = mkdtempSync(join(tmpdir(), 'atlas-'));
mkdirSync(join(folder, 'assets'));
writeFileSync(join(folder, 'index.html'), '<title>Atlas</title>');
writeFileSync(join(folder, 'assets', 'app.js'), 'let a;');
writeFileSync(join(folder, '_headers'), readFileSync('public/_headers'));
const app = createApp(folder);

afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(folder, { recursive: true }));

it('serves the page with the security policy, and without forcing https on the whole host', async () => {
  const response = await app.request('/');
  expect(await response.text()).toBe('<title>Atlas</title>');
  expect(response.headers.get('Content-Security-Policy')).toContain("connect-src 'self' https://management.azure.com;");
  expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  expect(response.headers.get('Strict-Transport-Security')).toBeNull();
  expect(response.headers.get('Cache-Control')).toBe('no-cache');
});

it('serves scripts, zipped if asked, for browsers to keep', async () => {
  const response = await app.request('/assets/app.js', { headers: { 'Accept-Encoding': 'gzip, br' } });
  expect(response.headers.get('Content-Type')).toContain('text/javascript');
  expect(response.headers.get('Content-Encoding')).toBe('gzip');
  expect(response.headers.get('Cache-Control')).toContain('immutable');
  expect((await app.request('/assets/app.js')).headers.get('Content-Encoding')).toBeNull();
});

it.each(['/_headers', '/..%2f..%2fetc%2fpasswd', '/anything'])('answers %s with the page, not a file', async (path) => {
  expect(await (await app.request(path)).text()).toBe('<title>Atlas</title>');
});

it('does not answer a missing script with the page', async () => {
  expect((await app.request('/assets/old.js')).status).toBe(404);
});

it('runs the same API as the Worker', async () => {
  const azure = vi.fn(async (_url: string) => Response.json({ data: [] }));
  vi.stubGlobal('fetch', azure);
  const body = JSON.stringify({ scope: { subscriptionId: '11111111-2222-3333-4444-555555555555' } });
  const response = await app.request('/api/resources', { method: 'POST', headers: { Authorization: 'Bearer a.b.c' }, body });
  expect(await response.json()).toEqual({ data: [] });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(new URL(azure.mock.calls[0]![0]).host).toBe('management.azure.com');
  expect((await app.request('/api/resources', { method: 'POST', body })).status).toBe(401);
});

it.each([
  ['atlas.corp:80', '/a?b', 443, 'https://atlas.corp/a?b'],
  ['10.0.0.5', '/', 8443, 'https://10.0.0.5:8443/'],
  ['[::1]:80', '/', 443, 'https://[::1]/'],
  ['evil.example/x', '/', 443, null],
  ['atlas.corp', 'http://evil.example/', 443, null],
  [undefined, '/', 443, null],
])('redirects http for %s %s', (host, path, port, address) => {
  expect(httpsAddress(host, path, port)).toBe(address);
});
