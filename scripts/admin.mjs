import { report, saveTarget } from './brief.mjs';
import { commercial } from './erpnext.mjs';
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
    const target = req.method === 'POST' && req.url === '/targets';
    if (
      target &&
      (req.headers.origin !==
        (remote ? 'https://' : 'http://') + req.headers.host ||
        req.headers['content-type'] !== 'application/x-www-form-urlencoded')
    )
      return fail(403, 'Forbidden');
    const post =
      remote &&
      req.method === 'POST' &&
      ['/login', '/logout'].includes(req.url);
    if (
      !post &&
      !target &&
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
      if (
        target &&
        (error || !user || (remote && user.email?.toLowerCase() !== email))
      )
        return fail(403, 'Sign in again');
      if (remote && (error || !user || user.email?.toLowerCase() !== email))
        return await login(req, res, db, email);
      if (error || !user)
        return fail(401, `Sign in at ${crmUrl} first and reload this page.`);
      const profile = await db
        .from('profiles')
        .select('account_role,account_id')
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
      const owner = profile.data.account_role === 'owner';
      if (target) {
        if (!owner || !profile.data.account_id)
          return fail(403, 'Owner required');
        return await saveTarget(req, res, db, profile.data.account_id);
      }
      const days = Number(req.url.split('=')[1] ?? 7);
      const result = await db.rpc('sales_workspace', { p_days: days });
      if (result.error || result.data?.calls == null)
        return fail(503, 'Team report unavailable');
      const [extra, erp, quotes] = await Promise.all([
        db.rpc('owner_brief', { p_days: days }),
        owner ? commercial(profile.data.account_id, days) : null,
        owner ? db.rpc('quotation_summary', { p_days: days }) : null,
      ]);
      const html = report(
        result.data,
        days,
        crmUrl,
        extra.error ? null : extra.data,
        owner,
        erp,
        quotes?.error ? null : quotes?.data
      );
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
