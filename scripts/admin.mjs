import { accessGate, host, login } from './access.mjs';
import { createServer } from 'node:http';
import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from '@supabase/ssr';

function session(req, res, remote) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      ...(remote
        ? {
            cookieOptions: {
              name: '__Host-wacrm-owner',
              secure: true,
              httpOnly: true,
              sameSite: 'lax',
              path: '/',
            },
          }
        : {}),
      cookies: {
        getAll: () => parseCookieHeader(req.headers.cookie ?? ''),
        setAll: (items) => {
          for (const { name, value, options } of items)
            res.appendHeader(
              'Set-Cookie',
              serializeCookieHeader(name, value, options)
            );
        },
      },
    }
  );
}

const escape = (value) =>
  String(value ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
function table(headings, rows) {
  return (
    '<div><table><thead><tr>' +
    headings.map((h) => '<th>' + h + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (row) =>
          '<tr>' +
          row.map((v) => '<td>' + escape(v) + '</td>').join('') +
          '</tr>'
      )
      .join('') +
    '</tbody></table></div>'
  );
}
function report(data, days, crmUrl) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WACRM · Sales monitoring</title>
<style>body{background:#f4f7fa;color:#193449;font:16px/1.5 system-ui;max-width:1050px;margin:auto;padding:4vw}div{overflow:auto;background:white;border-radius:12px;margin:16px 0}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:12px;border-bottom:1px solid #edf1f5}th,a{color:#00685c}nav a{margin-right:16px}h2{font-size:20px}</style>
<nav><a href="${crmUrl}/dashboard">WACRM</a>${[1, 7, 30, 90].map((d) => `<a href="/?days=${d}">${d}d</a>`).join('')}</nav>
<h1>Sales monitoring</h1>
<h2>Open pipeline now</h2>
${table(['Open', 'Due', 'Unscheduled', 'Unassigned'], [[data.open, data.due, data.unscheduled, data.unassigned]])}
<h2>Last ${days} days</h2>
${table(['AgentsOS calls', 'Deals won', 'Deals lost'], [[data.calls, data.won, data.lost]])}
<h2>Team performance</h2>
<p>Open, due and unscheduled counts are current. Completed follow-ups and wins use the selected period.</p>
${table(
  ['Team member', 'Open', 'Due', 'Unscheduled', 'Completed', 'Won'],
  data.team.map((m) => [
    m.name,
    m.open,
    m.due,
    m.unscheduled,
    m.completed,
    m.won,
  ])
)}
<h2>Recent activity</h2>
${table(
  ['Time (IST)', 'Team member', 'Action'],
  data.activity.map((e) => [
    new Date(e.created_at).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
    }),
    e.actor_name,
    e.kind.replaceAll('_', ' '),
  ])
)}
</html>`;
}

export function adminServer(
  client = session,
  port = 3000,
  gate = accessGate()
) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    function fail(status, message) {
      res.writeHead(status, { 'Content-Type': 'text/plain' });
      res.end(message);
    }
    const remote = req.headers.host === host;
    const email =
      remote && gate
        ? await gate(req.headers['cf-access-jwt-assertion'])
        : null;
    if (
      remote
        ? !email
        : !['localhost:3001', '127.0.0.1:3001'].includes(req.headers.host) ||
          req.headers['sec-fetch-site'] === 'cross-site' ||
          req.headers['cf-ray'] ||
          req.headers['x-forwarded-host']
    )
      return fail(403, 'Forbidden');
    const post =
      remote &&
      req.method === 'POST' &&
      ['/login', '/logout'].includes(req.url);
    if (
      !post &&
      (req.method !== 'GET' || !/^\/(?:\?days=(1|7|30|90))?$/.test(req.url))
    )
      return fail(404, 'Unknown report');
    const crmUrl = remote
      ? 'https://crm.neway.asia'
      : `http://${req.headers.host.split(':')[0]}:${port}`;
    try {
      const db = client(req, res, remote);
      if (post) return await login(req, res, db, email);
      const {
        data: { user },
        error,
      } = await db.auth.getUser();
      if (remote && (error || !user || user.email?.toLowerCase() !== email))
        return await login(req, res, db, email);
      if (error || !user)
        return fail(401, `Sign in at ${crmUrl} first and reload this page.`);
      const profile = await db
        .from('profiles')
        .select('account_role')
        .eq('user_id', user.id)
        .single();
      if (
        profile.error ||
        !(remote ? ['owner'] : ['owner', 'admin']).includes(
          profile.data?.account_role
        )
      )
        return fail(
          403,
          remote
            ? 'Owner access required.'
            : 'Owner or administrator access required.'
        );
      const days = Number(req.url.split('=')[1] ?? 7);
      const result = await db.rpc('sales_workspace', { p_days: days });
      if (result.error || result.data?.calls == null)
        return fail(503, 'Team report unavailable');
      const html = report(result.data, days, crmUrl);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        remote
          ? html.replace(
              '</nav>',
              '<form action="/logout" method="post"><button>Sign out</button></form></nav>'
            )
          : html
      );
    } catch {
      return fail(503, 'Unable to load sales monitoring');
    }
  });
}
