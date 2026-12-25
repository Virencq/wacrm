import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const origin = process.env.WACRM_SOFTPHONE_ORIGIN;
    const secret = process.env.WACRM_SOFTPHONE_SECRET;
    if (!origin || !secret || secret.length < 32 || process.env.WACRM_SOFTPHONE_ACCOUNT_ID !== ctx.accountId)
      return NextResponse.json({error:'Server calling not configured'},{status:503});
    const url = new URL('/api/v1/telephony/softphone/capabilities',origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))
      return NextResponse.json({error:'Invalid calling server'},{status:503});
    const res = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify({account_id:ctx.accountId}),redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
    if (!res.ok) return NextResponse.json({error:'Phone capabilities unavailable'},{status:502});
    const data = await res.json();
    const modes = Array.isArray(data.modes) ? data.modes : [];
    return NextResponse.json(
      {
        registeredPhone: modes.includes('registered_sip_phone'),
        browserAudio: data.browser_audio === true && modes.includes('browser_webrtc'),
        browserHangup: data.browser_hangup === true,
        singleLegBrowser: data.single_pstn_leg_browser_call === true,
        modes,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch(err) { return toErrorResponse(err); }
}
