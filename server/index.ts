/** Atlas on your own server. Settings come from the environment; see server/rhel9/azure-atlas.env. */
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { join } from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { createApp, httpsAddress } from './app';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function port(name: string, value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error(`${name} must be a port number, not "${value}".`);
  return number;
}

function listen(server: Server, on: number, what: string) {
  server.on('error', (error) => {
    console.error(`${what} could not start: ${error.message}`);
    process.exit(1);
  });
  // Without a host, Node listens on every IPv4 and IPv6 address.
  server.listen(on, process.env.HOST || undefined, () => console.log(`${what} is listening on port ${on}`));
  return server;
}

try {
  const httpsPort = port('PORT', process.env.PORT || '443');
  const app = createApp(join(import.meta.dirname, 'public'));

  // There is deliberately no plain http mode: the page sends an Azure token.
  const servers = [
    listen(
      createHttpsServer(
        { cert: readFileSync(setting('TLS_CERT')), key: readFileSync(setting('TLS_KEY')), minVersion: 'TLSv1.2' },
        getRequestListener(app.fetch),
      ),
      httpsPort,
      'Azure Atlas (https)',
    ),
  ];

  if (process.env.HTTP_PORT) {
    const redirect = createHttpServer((request, response) => {
      const address = httpsAddress(request.headers.host, request.url, httpsPort);
      response.writeHead(address ? 308 : 400, address ? { Location: address } : {}).end();
    });
    servers.push(listen(redirect, port('HTTP_PORT', process.env.HTTP_PORT), 'Redirect to https'));
  }

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      for (const server of servers) server.close();
      // Give running requests a moment to finish.
      setTimeout(() => process.exit(0), 5000).unref();
      for (const server of servers) server.closeIdleConnections();
    });
  }
} catch (error) {
  console.error(`Azure Atlas could not start: ${(error as Error).message}`);
  process.exit(1);
}
