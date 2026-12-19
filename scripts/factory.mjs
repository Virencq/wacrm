import { salesHttps } from './sales-https.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const port = Number(process.argv[2] ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('Invalid CRM port.');
if (
  !process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)
  throw Error('Configure Supabase in .env.local');

const root = fileURLToPath(new URL('../', import.meta.url));
const next = fileURLToPath(
  new URL('../node_modules/next/dist/bin/next', import.meta.url)
);

const sales = salesHttps(port);
const tokenFile = process.env.WACRM_TUNNEL_TOKEN_FILE;
if (
  tokenFile &&
  (port !== 3000 ||
    sales ||
    !process.env.NEXT_PUBLIC_SITE_URL?.startsWith('https://'))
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

  if (crm?.pid && crm.exitCode === null && !crm.signalCode) crm.kill();
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => shutdown(0));
const probe = createServer();
probe.once('error', (error) => {
  console.error(
    'WACRM cannot use port ' + port + '. Stop the existing instance first.',
    error.code
  );
  shutdown(1);
});
probe.listen(port, '127.0.0.1', () => probe.close(start));
function start() {
  if (stopping) return;
  console.log('WACRM dashboard http://127.0.0.1:' + port + '/dashboard');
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
}
