// eSSL relay for terminals without HTTPS: the machine sends plain HTTP to this
// computer on the campus LAN, and this forwards it to CampusHR over HTTPS.
// Needs only Node 18+. Run: node essl-relay.mjs https://your-campushr-domain
// Set ESSL_RELAY_SECRET to the same value as on the server, if it has one.
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';

const MAX_BODY_BYTES = 1024 * 1024; // the server's own limit

export function createRelay(target, log = console.log, secret = '') {
  return createServer(async (req, res) => {
    const reply = (status, body) => {
      log(
        `${new Date().toLocaleString()} ${req.method} ${req.url} -> ${status}`,
      );
      // A length, because a simple terminal may not read chunked replies.
      res
        .writeHead(status, {
          'content-type': 'text/plain',
          'content-length': Buffer.byteLength(body),
        })
        .end(body);
    };
    try {
      // Only the device routes are forwarded, never the rest of the site.
      const url = new URL(req.url, 'http://relay');
      if (!url.pathname.startsWith('/iclock/')) return reply(404, 'Not found');

      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) return reply(413, 'Too large');
        chunks.push(chunk);
      }

      const upstream = await fetch(new URL(url.pathname + url.search, target), {
        method: req.method,
        headers: {
          'content-type': req.headers['content-type'] ?? 'text/plain',
          ...(secret && { 'x-campushr-relay-secret': secret }),
        },
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
        redirect: 'manual',
        // Long, because a first upload of stored punches can be a big batch.
        signal: AbortSignal.timeout(300_000),
      });
      reply(upstream.status, await upstream.text());
    } catch (error) {
      // Anything but 200 makes the machine keep the punches and try again.
      log(`Could not reach CampusHR: ${error.cause?.message ?? error.message}`);
      reply(502, 'Upstream unavailable');
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [target, port = '8081'] = process.argv.slice(2);
  if (!target?.startsWith('https://')) {
    console.error(
      'Usage: node essl-relay.mjs https://your-campushr-domain [port]',
    );
    process.exit(1);
  }
  const secret = process.env.ESSL_RELAY_SECRET?.trim();
  createRelay(target, console.log, secret).listen(Number(port), () => {
    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter((i) => i.family === 'IPv4' && !i.internal)
      .map((i) => i.address);
    console.log(
      secret
        ? 'Sending ESSL_RELAY_SECRET with each request.'
        : 'ESSL_RELAY_SECRET is not set. Requests are sent without it.',
    );
    console.log(
      `Relay running. On the machine set Server Address to ${addresses.join(' or ')}, port ${port}.`,
    );
  });
}
