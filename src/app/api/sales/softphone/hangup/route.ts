import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
export async function POST(request: Request) {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({error:'Forbidden'},{status:403});
    const ctx = await getCurrentAccount();
    const runId = (await request.json()).runId;
    if (!Number.isSafeInteger(runId) || runId < 1) return NextResponse.json({error:'Invalid call reference'},{status:400});
    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (!origin || !secret || secret.length < 32 || process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId)
      return NextResponse.json({error:'Server calling not configured'},{status:503});
    const url = new URL('/api/v1/telephony/softphone/crm-cancel',origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))
      return NextResponse.json({error:'Invalid calling server'},{status:503});
    const res = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({account_id:ctx.accountId,user_id:ctx.userId,run_id:runId}),redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
    if (!res.ok) return NextResponse.json({error:'Hangup not confirmed or provider call reference unavailable'},{status:res.status===404?404:res.status===409?409:502});
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== 'object')
      return NextResponse.json({error:'Calling server returned an invalid hangup response. Call end is unconfirmed.'},{status:502});
    return NextResponse.json(body,{headers:{'Cache-Control':'no-store'}});
  } catch(err) { return toErrorResponse(err); }
}
