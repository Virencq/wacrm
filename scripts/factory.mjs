import { salesHttps } from './sales-https.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adminServer } from './admin.mjs';

const port = Number(process.argv[2] ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3001)
  throw Error('Invalid CRM port. Port 3001 is reserved for monitoring.');
if (
  !process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)
  throw Error('Configure Supabase in .env.local');

const root = fileURLToPath(new URL('../', import.meta.url));
const next = fileURLToPath(
  new URL('../node_modules/next/dist/bin/next', import.meta.url)
);
const monitor = adminServer(undefined, port);
const sales = salesHttps(port);
const tokenFile = process.env.WACRM_TUNNEL_TOKEN_FILE;
if (
  tokenFile &&
  (port !== 3000 ||
    sales ||
    process.env.NEXT_PUBLIC_SITE_URL !== 'https://crm.neway.asia')
)
  throw Error('Check tunnel settings in docs/cloudflare.md');
let tunnel;
let crm;
let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  if (tunnel?.pid && tunnel.exitCode === null && !tunnel.signalCode)
    tunnel.kill();
  sales?.close();
  sales?.closeAllConnections();
  monitor.close();
  monitor.closeAllConnections();
  if (crm?.pid && crm.exitCode === null && !crm.signalCode) crm.kill();
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => shutdown(0));
monitor.once('error', (error) => {
  console.error('Monitoring failed:', error.message);
  shutdown(1);
});
monitor.listen(3001, '127.0.0.1', () => {
  if (stopping) return monitor.close();
  console.log('Owner monitoring http://127.0.0.1:3001');
  if (process.env.NEXT_PUBLIC_SITE_URL === 'https://crm.neway.asia') {
    console.log('Sales route: crm.neway.asia -> 127.0.0.1:' + port);
    console.log(
      process.env.WACRM_ACCESS_AUD
        ? 'Owner route: admin-crm.neway.asia -> 127.0.0.1:3001 (Access required)'
        : 'Remote monitoring disabled. Configure Access before adding the owner route.'
    );
    console.log(
      tokenFile
        ? 'Starting managed connector after CRM readiness check.'
        : 'Use an external cloudflared service for public access.'
    );
  }
  crm = spawn(
    process.execPath,
    [next, 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    { cwd: root, stdio: 'inherit' }
  );
  sales?.once('error', (error) => {
    console.error('Sales HTTPS failed:', error.message);
    shutdown(1);
  });
  sales?.listen(443, process.env.WACRM_LAN_IP, () =>
    console.log(
      'Sales dashboard',
      new URL('/dashboard', process.env.NEXT_PUBLIC_SITE_URL).href
    )
  );
  if (tokenFile) {
    // Start the connector only after this CRM process owns its port.
    const check = async () => {
      if (stopping) return;
      try {
        const response = await fetch('http://127.0.0.1:3000/login', {
          redirect: 'manual',
          signal: AbortSignal.timeout(4000),
        });
        await response.body?.cancel();
        if (!response.ok) throw Error();
      } catch {
        if (!stopping) setTimeout(check, 1500);
        return;
      }
      if (stopping) return;
      tunnel = spawn(
        'cloudflared',
        ['tunnel', 'run', '--token-file', tokenFile],
        {
          stdio: 'inherit',
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            HOME: process.env.HOME,
            USERPROFILE: process.env.USERPROFILE,
          },
        }
      );
      tunnel.once('error', (err) => {
        console.error(err.message);
        shutdown(1);
      });
      tunnel.once('exit', () => shutdown(1));
    };
    crm.once('spawn', () => setTimeout(check, 2000));
  }
  crm.once('error', (error) => {
    console.error('CRM failed:', error.message);
    shutdown(1);
  });
  crm.once('exit', (code) => shutdown(code ?? 1));
});
