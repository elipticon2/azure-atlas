import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { app as api } from '../worker/api';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** The security headers Cloudflare reads from the same file, so both kinds of hosting send one policy. */
export function readHeaders(text: string): [string, string][] {
  return text
    .split('\n')
    .flatMap((line): [string, string][] => {
      const match = /^\s+([\w-]+):\s*(.+)$/.exec(line);
      return match ? [[match[1]!, match[2]!.trim()]] : [];
    })
    // This would force https on every other site and port of the same host name, which Atlas does not own.
    .filter(([name]) => name.toLowerCase() !== 'strict-transport-security');
}

/** The API and the page. The files are few and small, so they are kept in memory and no request ever names a path on disk. */
export function createApp(folder: string): Hono {
  const headers = readHeaders(readFileSync(join(folder, '_headers'), 'utf8'));
  const files = new Map(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== '_headers')
      .map((entry) => {
        const file = join(entry.parentPath, entry.name);
        const type = TYPES[extname(file)] ?? 'application/octet-stream';
        const body = new Uint8Array(readFileSync(file));
        const zipped = type.startsWith('font/') ? null : new Uint8Array(gzipSync(body));
        return [`/${file.slice(folder.length + 1).split(sep).join('/')}`, { type, body, zipped }];
      }),
  );
  const page = files.get('/index.html');
  if (!page) throw new Error(`There is no index.html in ${folder}.`);

  const site = new Hono();
  site.use('*', async (c, next) => {
    await next();
    for (const [name, value] of headers) c.header(name, value);
  });
  site.all('/api/*', (c) => api.fetch(c.req.raw));
  site.get('*', (c) => {
    const { path } = c.req;
    const file = files.get(path);
    // A missing script must not be answered with the page.
    if (!file && path.startsWith('/assets/')) return c.text('Not found', 404);
    const { type, body, zipped } = file ?? page;
    c.header('Content-Type', type);
    c.header('Vary', 'Accept-Encoding');
    c.header('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (!zipped || !/\bgzip\b/.test(c.req.header('Accept-Encoding') ?? '')) return c.body(body);
    c.header('Content-Encoding', 'gzip');
    return c.body(zipped);
  });
  return site;
}

/** Where a plain http request should go instead. Null when it does not say which host it wants. */
export function httpsAddress(host: string | undefined, path: string | undefined, port: number): string | null {
  if (!host || !/^([\w.-]+|\[[\da-f:.]+\])(:\d+)?$/i.test(host) || !path?.startsWith('/')) return null;
  return `https://${host.replace(/:\d+$/, '')}${port === 443 ? '' : `:${port}`}${path}`;
}
