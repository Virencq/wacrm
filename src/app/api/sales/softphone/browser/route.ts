import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';

export async function POST(request: Request) {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site')
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const ctx = await getCurrentAccount();
    const body = await request.json();
    const dealId = body?.dealId;
    if (
      typeof dealId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dealId)
    )
      return NextResponse.json({ error: 'Invalid lead' }, { status: 400 });

    // SIP-independent authorization: verifies open assigned deal, role, and opt-out.
    const { data, error } = await ctx.supabase.rpc('browser_call_context', {
      p_deal: dealId,
    });
    if (error) {
      const missingFunction = error.code === 'PGRST202' || error.code === '42883';
      return NextResponse.json(
        {
          error: missingFunction
            ? 'Browser calling database function unavailable. Ask the administrator to verify migration 086 and reload the Supabase schema cache.'
            : 'Could not check lead eligibility. Ask the administrator to check database access.',
        },
        { status: 503 }
      );
    }
    if (
      !data ||
      data.deal_id !== dealId.toLowerCase() ||
      data.account_id !== ctx.accountId ||
      data.user_id !== ctx.userId
    )
      return NextResponse.json(
        { error: 'Lead unavailable, opted out, or not assigned to you' },
        { status: 403 }
      );

    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (
      !origin ||
      !secret ||
      secret.length < 32 ||
      process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId
    )
      return NextResponse.json(
        { error: 'Server calling not configured' },
        { status: 503 }
      );

    const url = new URL('/api/v1/telephony/browser-phone/session', origin);
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    )
      return NextResponse.json({ error: 'Invalid calling server' }, { status: 503 });

    // The API may use a private/loopback URL while browsers need the public WSS gateway.
    // Trust only the explicitly configured origin (or the API origin by default).
    let gateway: URL;
    try {
      gateway = new URL(process.env.WACRM_SOFTPHONE_PUBLIC_ORIGIN || url.origin);
      const local = ['localhost', '127.0.0.1'].includes(gateway.hostname);
      if (
        (gateway.protocol !== 'https:' && !(gateway.protocol === 'http:' && local)) ||
        gateway.username || gateway.password ||
        gateway.pathname !== '/' || gateway.search || gateway.hash
      ) throw new Error('Invalid gateway origin');
      gateway.protocol = gateway.protocol === 'https:' ? 'wss:' : 'ws:';
    } catch {
      return NextResponse.json(
        { error: 'Invalid WACRM_SOFTPHONE_PUBLIC_ORIGIN. Set it to the AgentsOS public HTTPS origin.' },
        { status: 503 }
      );
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + secret,
      },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    });
    if (!res.ok) {
      const status =
        res.status === 409 ? 409 : res.status === 503 ? 503 : res.status === 403 ? 403 : 502;
      let message = `AgentsOS browser session failed (HTTP ${res.status}).`;
      let activeRunId: number | undefined;
      try {
        const errBody = await res.json();
        if (typeof errBody?.detail === 'string' && errBody.detail.trim())
          message = errBody.detail;
        if (res.status === 409 && Number.isSafeInteger(errBody?.detail?.active_run_id) &&
            errBody.detail.active_run_id > 0) {
          activeRunId = errBody.detail.active_run_id;
          message = 'You already have an active call. End it before dialing again.';
        }
      } catch {
        // Keep generic message
      }
      return NextResponse.json({ error: message, activeRunId }, { status });
    }

    const payload = await res.json();
    if (
      !Number.isSafeInteger(payload?.run_id) ||
      typeof payload?.session_token !== 'string' ||
      typeof payload?.ws_url !== 'string'
    )
      return NextResponse.json({ error: 'Invalid call session' }, { status: 502 });

    let wsParsed: URL;
    try {
      wsParsed = new URL(payload.ws_url);
    } catch {
      return NextResponse.json({ error: 'Invalid call session' }, { status: 502 });
    }
    if (
      wsParsed.origin !== gateway.origin ||
      wsParsed.username || wsParsed.password || wsParsed.search || wsParsed.hash ||
      wsParsed.pathname !== '/api/v1/telephony/browser-phone/ws/' + payload.run_id
    )
      return NextResponse.json(
        { error: 'Invalid calling gateway. Set WACRM_SOFTPHONE_PUBLIC_ORIGIN to match AgentsOS PLIVO_SOFTPHONE_PUBLIC_ORIGIN.' },
        { status: 502 }
      );

    return NextResponse.json(
      {
        runId: payload.run_id,
        sessionToken: payload.session_token,
        expiresAt: payload.expires_at,
        wsUrl: payload.ws_url,
        iceServers: Array.isArray(payload.ice_servers) ? payload.ice_servers : [],
        iceTransportPolicy:
          payload.ice_transport_policy === 'relay' ? 'relay' : 'all',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
