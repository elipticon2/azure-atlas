import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { createServer } from 'node:https';
import { networkInterfaces } from 'node:os';
import type { Plugin } from 'vite';

const FOLDER = '.cert';
const [KEY, CERTIFICATE] = [`${FOLDER}/key.pem`, `${FOLDER}/cert.pem`];

/** Made once and kept, so that a browser that has accepted it does not ask again each time. */
function certificate() {
  if (!existsSync(KEY) || !existsSync(CERTIFICATE)) {
    mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', '/CN=Azure Atlas (local)', '-keyout', KEY, '-out', CERTIFICATE],
      { stdio: 'ignore' },
    );
    chmodSync(KEY, 0o600);
  }
  return { key: readFileSync(KEY), cert: readFileSync(CERTIFICATE) };
}

/**
 * Lets other devices on the network open the development server. They get HTTPS only,
 * because the page sends an Azure token that others on the network could otherwise read.
 */
export function lan(port: number): Plugin {
  return {
    name: 'atlas-lan',
    apply: 'serve',
    configureServer({ config, httpServer }) {
      if (!httpServer || process.env.VITEST) return;
      const { host, port: target } = config.server;
      const forward = ({ url, method, headers }: IncomingMessage) =>
        request({ host: host as string, port: target, path: url, method, headers: { ...headers, host: `${host as string}:${target}` } });

      const server = createServer(certificate(), (incoming, outgoing) => {
        const upstream = forward(incoming);
        upstream.on('response', (response) => {
          // A browser that remembers this header refuses the self-made certificate from then on.
          delete response.headers['strict-transport-security'];
          outgoing.writeHead(response.statusCode!, response.headers);
          response.pipe(outgoing);
        });
        upstream.on('error', () => outgoing.destroy());
        outgoing.on('close', () => upstream.destroy());
        incoming.pipe(upstream);
      });
      // Vite's live reload.
      server.on('upgrade', (incoming, socket, head) => {
        const upstream = forward(incoming);
        upstream.on('upgrade', (response, other, otherHead) => {
          const lines = Object.entries(response.headers).map(([name, value]) => `${name}: ${String(value)}`);
          socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
          socket.write(otherHead);
          other.write(head);
          socket.pipe(other).pipe(socket);
          other.on('error', () => socket.destroy());
          socket.on('error', () => other.destroy());
          socket.on('close', () => other.destroy());
        });
        upstream.on('response', () => socket.destroy());
        upstream.on('error', () => socket.destroy());
        upstream.end();
      });
      server.on('error', (error) => config.logger.error(`Not available on the network: ${error.message}`));
      httpServer.once('listening', () =>
        server.listen(port, '0.0.0.0', () => {
          const addresses = Object.values(networkInterfaces()).flatMap((list) => list ?? []);
          for (const { address } of addresses.filter(({ family, internal }) => family === 'IPv4' && !internal)) {
            config.logger.info(`  On your network: https://${address}:${port}/`);
          }
        }),
      );
      httpServer.once('close', () => {
        server.close();
        server.closeAllConnections();
      });
    },
  };
}
