import { Hono } from 'hono';
import { app } from './api';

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
