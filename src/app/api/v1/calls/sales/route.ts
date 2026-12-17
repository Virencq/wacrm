import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

async function authorize(request: Request) {
  const ctx = await requireApiKey(request, 'calls:write');
  return ctx.scopes.includes('contacts:write') && ctx.scopes.includes('deals:write') ? ctx : null;
}

export async function GET(request: Request) {
  try {
    const ctx = await authorize(request);
    if (!ctx) return fail('forbidden', 'Requires contacts:write and deals:write',403);
    const check = await ctx.supabase.from('deals').select('follow_up_at,agentsos_link').eq('account_id',ctx.accountId).limit(1);
    if (check.error) return fail('unavailable','Apply migration 062',503);
    const pipeline = await ctx.supabase.from('pipelines').select('id').eq('account_id',ctx.accountId).ilike('name','Sales Pipeline').single();
    if (!pipeline.data) return fail('bad_request','Select a unique Sales Pipeline',409);
    const stages = await ctx.supabase.from('pipeline_stages').select('name').eq('pipeline_id',pipeline.data.id);
    const names = (stages.data || []).map(row => String(row.name).trim().toLowerCase());
    if (['new lead','qualified'].some(name=>names.filter(x=>x===name).length!==1))
      return fail('bad_request','Check New Lead and Qualified stages',409);
    return ok({ready:true, account_id:ctx.accountId});
  } catch (err) { return toApiErrorResponse(err); }
}

export async function POST(request: Request) {
  try {
    const ctx = await authorize(request);
    if (!ctx) return fail('forbidden','Missing sales permissions',403);
    const b = await request.json().catch(()=>null);
    if (!b || b.account_id!==ctx.accountId || typeof b.phone!=='string' || !/^\+[1-9]\d{6,14}$/.test(b.phone)
      || typeof b.event_id!=='string' || !/^[a-f0-9]{64}$/.test(b.event_id)
      || !['new','qualified','opt_out','note'].includes(b.stage)
      || typeof b.summary!=='string' || !b.summary.trim() || b.summary.length>3000
      || typeof b.started_at!=='string' || !Number.isFinite(Date.parse(b.started_at))
      || (b.follow_up!=null && (typeof b.follow_up!=='string'||!Number.isFinite(Date.parse(b.follow_up))))
      || ['product','name','email','company'].some(k=>b[k]!=null && (typeof b[k]!=='string'||b[k].length>200)))
      return fail('bad_request','Invalid call details',400);
    let link: URL;
    try { link=new URL(b.link); } catch { return fail('bad_request','Invalid link',400); }
    if ((link.protocol!=='https:' && !['http://localhost:3005','http://127.0.0.1:3005'].includes(link.origin))
      || link.username || link.password || link.search || link.hash || !/^\/workflow\/\d+\/run\/\d+$/.test(link.pathname))
      return fail('bad_request','Expected signed-in call page',400);
    const {data,error} = await ctx.supabase.rpc('agentsos_call_v1',{a:ctx.accountId,body:{...b,link:link.href}});
    if (error) return fail('unavailable','Call transaction failed. Check migrations and pipeline configuration.',503);
    return ok(data);
  } catch (err) { return toApiErrorResponse(err); }
}
