import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { isIPv4 } from 'node:net';

export function salesHttps(port, env = process.env) {
  const ip = env.WACRM_LAN_IP;
  if (!ip) return;
  if (!isIPv4(ip) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
    throw Error('WACRM_LAN_IP must be a private IPv4 address');
  const site = new URL(env.NEXT_PUBLIC_SITE_URL);
  if (
    site.protocol !== 'https:' ||
    site.port ||
    site.username ||
    site.password ||
    site.pathname !== '/' ||
    site.search ||
    site.hash
  )
    throw Error('Use an HTTPS origin on port 443 for NEXT_PUBLIC_SITE_URL');
  const server = createServer(
    {
      key: readFileSync(env.WACRM_TLS_KEY),
      cert: readFileSync(env.WACRM_TLS_CERT),
    },
    (req, res) => {
      if (
        req.headers.host !== site.host ||
        !req.url.startsWith('/') ||
        req.url.startsWith('//')
      ) {
        res.writeHead(400).end();
        return;
      }
      const headers = { ...req.headers };
      for (const key of Object.keys(headers)) {
        if (
          key.startsWith('x-forwarded-') ||
          key.startsWith('x-middleware-') ||
          [
            'connection',
            'forwarded',
            'upgrade',
            'proxy-connection',
            'keep-alive',
            'te',
            'trailer',
            'transfer-encoding',
            'x-real-ip',
          ].includes(key)
        )
          delete headers[key];
      }
      Object.assign(headers, {
        'x-forwarded-host': site.host,
        'x-forwarded-proto': 'https',
        'x-forwarded-port': '443',
        'x-forwarded-for': req.socket.remoteAddress,
      });
      const upstream = request(
        {
          hostname: '127.0.0.1',
          port,
          path: req.url,
          method: req.method,
          headers,
        },
        (response) => {
          const location = response.headers.location;
          if (location && location.startsWith('http://127.0.0.1:' + port + '/'))
            response.headers.location =
              site.origin + location.slice(('http://127.0.0.1:' + port).length);
          res.writeHead(response.statusCode, response.headers);
          response.on('error', () => res.destroy());
          response.pipe(res);
        }
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on('close', () => upstream.destroy());
      req.on('error', () => upstream.destroy());
      req.pipe(upstream);
    }
  );
  return server;
}
