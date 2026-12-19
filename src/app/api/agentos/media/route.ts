import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { isUuid } from '@/lib/api/v1/pagination';
import { canReadDealMedia, issueMediaTicket, mediaOrigin } from '@/lib/sales/media-grant';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
const unavailable = (status = 404) =>
  new Response('Call media unavailable.', { status, headers });

/** Authorize current WACRM membership/assignment on every playback request. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const dealId = url.searchParams.get('deal');
  const artifact = url.searchParams.get('artifact');
  if (!dealId || !isUuid(dealId) || !artifact || !['recording', 'transcript'].includes(artifact))
    return unavailable(400);
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return unavailable(401);

    // call_logs has no general browser read grant. Use service role solely
    // behind explicit verified user, account and assignment predicates.
    const admin = supabaseAdmin();
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('id,account_id,account_role').eq('user_id', user.id).maybeSingle();
    if (profileError || !profile) return unavailable();
    const { data: deal, error: dealError } = await admin.from('deals')
      .select('id,account_id,contact_id,assigned_to')
      .eq('id', dealId).eq('account_id', profile.account_id).maybeSingle();
    if (dealError || !deal || !canReadDealMedia(profile, deal)) return unavailable();

    // Use the trusted call receipt, never the editable deal.agentsos_link.
    // Latest successfully completed AI call linked to this exact deal.
    const { data: call, error: callError } = await admin.from('call_logs')
      .select('account_id,contact_id,provider,provider_call_id,status,agentsos_link,metadata')
      .eq('account_id', profile.account_id).eq('contact_id', deal.contact_id)
      .eq('provider', 'agentsos').eq('status', 'completed')
      .eq('metadata->>deal_id', deal.id)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(1).maybeSingle();
    if (callError || !call) return unavailable();

    const origin = mediaOrigin(process.env.AGENTOS_MEDIA_ORIGIN);
    const ticket = issueMediaTicket(profile, deal, call, artifact, process.env.WACRM_MEDIA_SECRET ?? '');
    if (!origin || !ticket) return unavailable(503);
    const upstream = await fetch(origin + '/api/v1/operations/crm-media', {
      method: 'POST', headers: { 'x-wacrm-media-ticket': ticket },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(50_000),
    });
    if (!upstream.ok || !upstream.body) return unavailable(upstream.status === 413 ? 413 : 404);
    const rawType = upstream.headers.get('content-type')?.split(';')[0];
    const contentType = artifact === 'transcript' ? 'text/plain; charset=utf-8' :
      (rawType && ['audio/wav', 'audio/mpeg', 'audio/ogg'].includes(rawType) ? rawType : null);
    if (!contentType) {
      await upstream.body.cancel();
      return unavailable();
    }
    return new Response(upstream.body, { headers: {
      ...headers, 'Content-Type': contentType, 'Content-Disposition': 'inline',
      ...(artifact === 'transcript' ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
    } });
  } catch { return unavailable(503); }
}
