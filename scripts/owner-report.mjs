import { accessGate } from './access.mjs';
import { commercial } from './erpnext.mjs';
import { report, saveTarget } from './brief.mjs';

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
};
const fail = (status, message) => new Response(message, { status, headers });
let verifier;

export async function serveBrief(
  req,
  ctx,
  verify = async (token) => {
    verifier ??= accessGate();
    return verifier ? verifier(token) : null;
  }
) {
  const { supabase: db, role, accountId, userId } = ctx;
  const owner = role === 'owner';
  if (!accountId || !userId || (!owner && role !== 'admin'))
    return fail(403, 'Manager access required.');
  const host = req.headers.get('host');
  const local =
    /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host ?? '') &&
    !req.headers.has('cf-ray') &&
    !req.headers.has('cf-connecting-ip') &&
    (!req.headers.has('x-forwarded-host') ||
      req.headers.get('x-forwarded-host') === host);
  const origin = local ? 'http://' + host : process.env.NEXT_PUBLIC_SITE_URL;
  if (!local) {
    if (
      !owner ||
      !origin?.startsWith('https://') ||
      new URL(origin).host !== host
    )
      return fail(403, 'Owner access required.');
    const email = await verify(req.headers.get('cf-access-jwt-assertion'));
    if (!email)
      return fail(
        403,
        'Configure Cloudflare Access for /dashboard/brief or open this report locally.'
      );
    const { data, error } = await db.auth.getUser();
    if (
      error ||
      data.user?.id !== userId ||
      data.user.email?.toLowerCase() !== email
    )
      return fail(403, 'Access identity mismatch.');
  }
  if (req.method === 'POST') {
    if (
      !owner ||
      req.headers.get('origin') !== new URL(origin).origin ||
      req.headers.get('content-type')?.split(';')[0] !==
        'application/x-www-form-urlencoded'
    )
      return fail(403, 'Owner and same-origin form required.');
    return saveTarget(req, db, accountId, headers);
  }
  const period = new URL(req.url).searchParams.get('days') ?? '7';
  if (!['1', '7', '30', '90'].includes(period))
    return fail(400, 'Invalid reporting period.');
  const days = Number(period);
  const result = await db.rpc('sales_workspace', { p_days: days });
  if (result.error || result.data?.calls == null)
    return fail(503, 'Team report unavailable');
  const [extra, erp, quotes] = await Promise.all([
    db.rpc('owner_brief', { p_days: days }),
    owner ? commercial(accountId, days) : null,
    owner ? db.rpc('quotation_summary', { p_days: days }) : null,
  ]);
  const html = report(
    result.data,
    days,
    '',
    extra.error ? null : extra.data,
    owner,
    erp,
    quotes?.error ? null : quotes?.data
  );
  return new Response(html, {
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
}
