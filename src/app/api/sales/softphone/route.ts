import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';

export async function POST(request: Request) {
  try {
    if (request.headers.get('sec-fetch-site') === 'cross-site')
      return NextResponse.json({error:'Forbidden'}, {status:403});
    const ctx = await getCurrentAccount();
    const { dealId } = await request.json();
    if (typeof dealId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dealId))
      return NextResponse.json({error:'Invalid lead'}, {status:400});
    const {data,error} = await ctx.supabase.rpc('softphone_call_context',{p_deal:dealId});
    if (error || !data || data.account_id !== ctx.accountId || data.user_id !== ctx.userId)
      return NextResponse.json({error:'Lead unavailable, opted out, or SIP endpoint not configured'}, {status:403});
    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (!origin || !secret || secret.length < 32 || process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId)
      return NextResponse.json({error:'Server calling not configured'}, {status:503});
    const url = new URL('/api/v1/telephony/softphone/start',origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))
      return NextResponse.json({error:'Invalid calling server'}, {status:503});
    const result = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+secret},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(15000),cache:'no-store'});
    if (!result.ok) return NextResponse.json({error:'Calling server rejected request'}, {status:result.status === 409 ? 409 : 502});
    const payload = await result.json();
    if (!Number.isSafeInteger(payload.run_id)) return NextResponse.json({error:'Invalid call reference'}, {status:502});
    return NextResponse.json({status:'requested',runId:payload.run_id});
  } catch (err) { return toErrorResponse(err); }
}
