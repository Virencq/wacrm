import { after } from 'next/server';
import { recordCatalogueRequest, automaticCatalogue } from '@/lib/sales/catalogue-service';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { validateSalesEvent } from '@/lib/sales/agentsos-event';

async function authorize(request: Request) {
  const ctx = await requireApiKey(request, 'calls:write');
  return ctx.scopes.includes('contacts:write') &&
    ctx.scopes.includes('deals:write')
    ? ctx
    : null;
}

export async function GET(request: Request) {
  try {
    const ctx = await authorize(request);
    if (!ctx)
      return fail('forbidden', 'Requires contacts:write and deals:write', 403);
    const check = await ctx.supabase
      .from('deals')
      .select('follow_up_at,agentsos_link')
      .eq('account_id', ctx.accountId)
      .limit(1);
    if (check.error) return fail('unavailable', 'Apply migration 062', 503);
    const upgraded = await ctx.supabase
      .from('contacts')
      .select('phone_opted_out_at')
      .eq('account_id', ctx.accountId)
      .limit(1);
    if (upgraded.error) return fail('unavailable', 'Apply migration 063', 503);
    const pipeline = await ctx.supabase
      .from('pipelines')
      .select('id')
      .eq('account_id', ctx.accountId)
      .ilike('name', 'Sales Pipeline')
      .single();
    if (!pipeline.data)
      return fail('bad_request', 'Select a unique Sales Pipeline', 409);
    const stages = await ctx.supabase
      .from('pipeline_stages')
      .select('name')
      .eq('pipeline_id', pipeline.data.id);
    const names = (stages.data || []).map((row) =>
      String(row.name).trim().toLowerCase()
    );
    if (
      ['new lead', 'qualified'].some(
        (name) => names.filter((x) => x === name).length !== 1
      )
    )
      return fail('bad_request', 'Check New Lead and Qualified stages', 409);
    const master = await ctx.supabase.from('erp_customers').select('merged_into').eq('account_id', ctx.accountId).limit(1);
    return ok({ ready: true, account_id: ctx.accountId, customer_capture: !master.error });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await authorize(request);
    if (!ctx) return fail('forbidden', 'Missing sales permissions', 403);
    const raw = await request.json().catch(() => null);
    const body = validateSalesEvent(raw, ctx.accountId);
    if (!body)
      return fail(
        'bad_request',
        'Invalid call details or signed-in call page',
        400
      );
    // Optional enhanced fields require migration 063. Do not silently drop
    // reconciliation or failed-call metadata against an older schema.
    const schema = await ctx.supabase
      .from('contacts')
      .select('phone_opted_out_at')
      .eq('account_id', ctx.accountId)
      .limit(1);
    if (schema.error)
      return fail(
        'unavailable',
        'Apply migration 063 before syncing sales calls',
        503
      );
    const master = await ctx.supabase.from('erp_customers').select('merged_into').eq('account_id', ctx.accountId).limit(1);
    if (master.error) return fail('unavailable', 'Apply migration 079 before syncing customer drafts', 503);
    const { data, error } = await ctx.supabase.rpc('agentsos_call_v1', {
      a: ctx.accountId,
      body,
    });
    if (error) {
      if (error.message === 'event conflict')
        return fail('bad_request', 'Event ID was used by another call', 409);
      return fail(
        'unavailable',
        'Call transaction failed. Check migrations and pipeline configuration.',
        503
      );
    }
    // Catalogue is a side effect of the existing receipt, never part of the
    // call transaction. A missing catalogue migration must not break calls.
    const requested = raw?.catalogue_request;
    if (body.status === 'completed' && body.stage !== 'opt_out' && !data?.phone_opted_out &&
        typeof requested === 'string' && requested.length <= 2000 && data?.contact_id) {
      after(async () => {
        try {
          const contactId = String(data.contact_id);
          await recordCatalogueRequest(ctx.supabase,ctx.accountId,contactId,body.event_id,requested);
          // A call is not a WhatsApp session. No new conversation or free-form
          // send outside an existing session; preserve request for approval.
          if (!ctx.scopes.includes('messages:send')) return;
          const {data:conv} = await ctx.supabase.from('conversations').select('id').eq('account_id',ctx.accountId).eq('contact_id',contactId).maybeSingle();
          if (conv?.id) await automaticCatalogue(ctx.supabase,ctx.accountId,conv.id,requested,'post_call');
        } catch (err) { console.error('[catalogue] post-call processing unavailable',err); }
      });
    }
    return ok(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

