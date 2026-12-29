import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { catalogueFiles, catalogueTarget, matchCatalogue, sendCatalogueFile } from '@/lib/sales/catalogue-service';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { downloadCatalogue } from '@/lib/sales/catalogue-drive';
import { outboundRisk } from '@/lib/sales/outbound-risk';
import { isUuid } from '@/lib/api/v1/pagination';

async function context(conversationId: string) {
  const ctx = await requireRole('agent');
  if (!isUuid(conversationId)) return null;
  const {data,error} = await ctx.supabase.from('conversations').select('id').eq('account_id',ctx.accountId).eq('id',conversationId).maybeSingle();
  if (error || !data) return null;
  const db = supabaseAdmin();
  const target = await catalogueTarget(db,ctx.accountId,conversationId);
  if (!target) return null;
  const {data:contact,error:contactError} = await ctx.supabase.from('contacts').select('id').eq('account_id',ctx.accountId).eq('id',target.contactId).maybeSingle();
  return !contactError && contact ? {...ctx,db,target} : null;
}
export async function GET(request: Request) {
  try {
    const conversationId = new URL(request.url).searchParams.get('conversation_id') ?? '';
    const ctx = await context(conversationId);
    if (!ctx) return NextResponse.json({error:'Conversation not found'},{status:404});
    if (!checkRateLimit('catalogue-list:'+ctx.userId,RATE_LIMITS.send).success) return NextResponse.json({error:'Try again shortly'},{status:429});
    const {mode,files} = await catalogueFiles(ctx.db,ctx.accountId);
    const params = new URL(request.url).searchParams;
    if (params.has('preview')) {
      const file = files.find(f=>f.id===params.get('preview') && f.version===params.get('version'));
      if (!file) return NextResponse.json({error:'File changed or unavailable'},{status:404});
      const bytes = await downloadCatalogue(file);
      return new Response(new Uint8Array(bytes).buffer,{headers:{'Content-Type':file.mimeType,'Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    }
    const {data:requests} = await ctx.db.from('sales_catalogue_requests').select('request_text,created_at').eq('account_id',ctx.accountId).eq('contact_id',ctx.target.contactId).order('created_at',{ascending:false}).limit(1);
    const latest = requests?.[0]?.request_text || ctx.target.latestText;
    const suggest = new URL(request.url).searchParams.get('suggest') === '1';
    const suggestions = suggest && mode !== 'manual' ? await matchCatalogue(ctx.db,ctx.accountId,conversationId,latest,files) : [];
    return NextResponse.json({mode,files,suggestions:suggestions.map(f=>f.id),request:requests?.[0]?.request_text ?? null,open:ctx.target.open});
  } catch (error) { return toErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(()=>null);
    if (!body || typeof body.conversation_id !== 'string' || !Array.isArray(body.file_ids) || body.file_ids.length !== 1 || typeof body.file_ids[0] !== 'string') return NextResponse.json({error:'Select one catalogue file'},{status:400});
    const ctx = await context(body.conversation_id);
    if (!ctx) return NextResponse.json({error:'Conversation not found'},{status:404});
    if (!ctx.target.open) return NextResponse.json({error:'WhatsApp session closed or contact opted out'},{status:409});
    if (!checkRateLimit('catalogue-send:'+ctx.userId,RATE_LIMITS.send).success) return NextResponse.json({error:'Try again shortly'},{status:429});
    const {files} = await catalogueFiles(ctx.db,ctx.accountId);
    const file = files.find(f=>f.id===body.file_ids[0] && f.version===body.version);
    if (!file) return NextResponse.json({error:'File changed or unavailable; refresh catalogue'},{status:409});
    if (ctx.role === 'agent') {
      const risk = outboundRisk([file.name]);
      if (risk) {
        const report = await ctx.supabase.rpc('report_outbound_risk',{p_chat:body.conversation_id,p_kind:risk});
        if (report.error || risk === 'Payment details blocked') return NextResponse.json({error:'Ask the owner to review this attachment'},{status:403});
      }
    }
    const status = await sendCatalogueFile(ctx.db,ctx.accountId,body.conversation_id,file,'manual',ctx.userId);
    return NextResponse.json({status});
  } catch (error) { return toErrorResponse(error); }
}
