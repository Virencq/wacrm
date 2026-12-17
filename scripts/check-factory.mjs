import { request } from 'node:http';
import { host, accessGate } from './access.mjs';

async function check(label, probe) {
  try {
    if (!(await probe())) throw Error('unexpected response');
    console.log('PASS', label);
  } catch (error) {
    console.error('FAIL', label, error.cause?.code ?? error.message);
    process.exitCode = 1;
  }
}
function localOwner(name, expected) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: 3001,
        headers: { Host: name },
        signal: AbortSignal.timeout(6000),
      },
      (res) => {
        res.resume();
        if (res.statusCode !== expected)
          reject(Error('HTTP ' + res.statusCode + ' expected ' + expected));
        else resolve(true);
      }
    );
    req.on('error', reject);
    req.end();
  });
}
async function probe(url, accept) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  if (!accept(response))
    throw Error('HTTP ' + response.status + ' did not match expected route');
  return true;
}
function login(origin) {
  return probe(
    origin + '/dashboard',
    (r) =>
      [302, 303, 307, 308].includes(r.status) &&
      r.headers.has('location') &&
      new URL(r.headers.get('location'), origin).origin === origin &&
      new URL(r.headers.get('location'), origin).pathname === '/login'
  );
}
await check('Sales 3000 redirects to login', () =>
  login('http://127.0.0.1:3000')
);
await check('Monitoring 3001 requires sign-in', () =>
  localOwner('127.0.0.1:3001', 401)
);
await check('Owner hostname rejects missing Access token', () =>
  localOwner(host, 403)
);
if (process.argv.includes('--public')) {
  await check('Sales HTTPS redirects to login', () =>
    login('https://crm.neway.asia')
  );
  if (accessGate()) {
    const team =
      'https://' + process.env.WACRM_ACCESS_TEAM + '.cloudflareaccess.com';
    await check(
      'Owner HTTPS redirects to configured Cloudflare Access team',
      () =>
        probe(
          'https://' + host + '/',
          (r) =>
            [302, 303, 307, 308].includes(r.status) &&
            r.headers.has('location') &&
            new URL(r.headers.get('location'), 'https://' + host).origin ===
              team
        )
    );
  } else console.log('SKIP owner HTTPS: Access is not configured locally.');
}
