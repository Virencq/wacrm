import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const runId = Number(new URL(request.url).searchParams.get('runId'));
    if (!Number.isSafeInteger(runId) || runId < 1) return NextResponse.json({error:'Invalid call reference'},{status:400});
    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (!origin || !secret || secret.length < 32 || process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId)
      return NextResponse.json({error:'Server calling not configured'},{status:503});
    const url = new URL('/api/v1/telephony/softphone/status',origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))
      return NextResponse.json({error:'Invalid calling server'},{status:503});
    const res = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({account_id:ctx.accountId,user_id:ctx.userId,run_id:runId}),redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
    if (!res.ok) return NextResponse.json({error:'Call status unavailable'},{status:res.status===404?404:502});
    return NextResponse.json(await res.json(),{headers:{'Cache-Control':'no-store'}});
  } catch(err) { return toErrorResponse(err); }
}
