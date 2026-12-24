import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (ctx.role !== 'owner' || request.headers.get('sec-fetch-site') === 'cross-site')
      return NextResponse.json({error:'Forbidden'}, {status:403});
    const {userId} = await request.json();
    if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId))
      return NextResponse.json({error:'Invalid member'}, {status:400});
    const {data,error} = await ctx.supabase.from('member_softphones').select('endpoint').eq('account_id',ctx.accountId).eq('user_id',userId).maybeSingle();
    if (error || !data) return NextResponse.json({error:'Save the SIP assignment first'}, {status:404});
    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (!origin || !secret || secret.length < 32 || process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId)
      return NextResponse.json({error:'Server calling not configured'}, {status:503});
    const url = new URL('/api/v1/telephony/softphone/test-ring',origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))
      return NextResponse.json({error:'Invalid calling server'}, {status:503});
    const res = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({account_id:ctx.accountId,endpoint:data.endpoint}),redirect:'error',signal:AbortSignal.timeout(15000)});
    return NextResponse.json(res.ok ? {status:'requested'} : {error:'Test ring failed'}, {status:res.ok ? 200 : 502});
  } catch(err) { return toErrorResponse(err); }
}
