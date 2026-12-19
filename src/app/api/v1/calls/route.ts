// ============================================================
// GET  /api/v1/calls  — list account call records (calls:read)
// POST /api/v1/calls  — record a call attempt/result (calls:write)
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { findOrCreateContact, resolveAuditUserId, ContactError } from '@/lib/api/v1/contacts';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import { parseListParams, keysetFilter, buildPage, isUuid } from '@/lib/api/v1/pagination';

const STATUSES = ['completed', 'no_answer', 'busy', 'failed', 'cancelled'] as const;

function optionalText(value: unknown, max = 12000): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned ? cleaned.slice(0, max) : null;
}
function validDate(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'calls:read');
    const url = new URL(request.url);
    const { limit, cursor } = parseListParams(request);
    const status = url.searchParams.get('status');
    if (status && !STATUSES.includes(status as (typeof STATUSES)[number])) {
      return fail('bad_request', "'status' is not supported", 400);
    }
    let query = ctx.supabase
      .from('call_logs')
      .select('id, contact_id, provider, provider_call_id, status, outcome, summary, transcript, duration_seconds, started_at, ended_at, metadata, created_at, contacts(id, phone, name, company)')
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);
    if (status) query = query.eq('status', status);
    const contactId = url.searchParams.get('contact_id');
    if (contactId && !isUuid(contactId)) return fail('bad_request', "'contact_id' must be a UUID", 400);
    if (contactId) query = query.eq('contact_id', contactId);
    const keyset = keysetFilter(cursor);
    if (keyset) query = query.or(keyset);
    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/calls] list error:', error);
      return fail('internal', 'Failed to list call records', 500);
    }
    const { items, nextCursor } = buildPage((data ?? []) as Array<{ id: string; created_at: string }>, limit);
    return okList(items, nextCursor);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'calls:write');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }
    const phone = typeof body.phone === 'string' ? parseInternationalPhone(body.phone) : null;
    if (!phone) return fail('bad_request', "'phone' must include + and country code", 400);

    const status = typeof body.status === 'string' ? body.status : 'completed';
    if (!STATUSES.includes(status as (typeof STATUSES)[number])) {
      return fail('bad_request', "'status' must be completed, no_answer, busy, failed or cancelled", 400);
    }
    const duration = body.duration_seconds === undefined ? 0 : Number(body.duration_seconds);
    if (!Number.isInteger(duration) || duration < 0 || duration > 86400) {
      return fail('bad_request', "'duration_seconds' must be an integer from 0 to 86400", 400);
    }
    const startedAt = validDate(body.started_at);
    const endedAt = validDate(body.ended_at);
    if (body.started_at && !startedAt) return fail('bad_request', "'started_at' must be a valid date", 400);
    if (body.ended_at && !endedAt) return fail('bad_request', "'ended_at' must be a valid date", 400);
    if (startedAt && endedAt && Date.parse(endedAt) < Date.parse(startedAt)) {
      return fail('bad_request', "'ended_at' cannot be earlier than 'started_at'", 400);
    }

    const provider = optionalText(body.provider, 80) ?? 'external';
    const providerCallId = optionalText(body.provider_call_id, 200);
    const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {};

    if (providerCallId) {
      const { data: existing, error: lookupError } = await ctx.supabase
        .from('call_logs')
        .select('id, contact_id, provider, provider_call_id, status, outcome, summary, duration_seconds, started_at, ended_at, created_at')
        .eq('account_id', ctx.accountId).eq('provider', provider).eq('provider_call_id', providerCallId).maybeSingle();
      if (lookupError) return fail('internal', 'Failed to check duplicate call record', 500);
      if (existing) return ok({ ...existing, duplicate: true }, 200);
    }

    const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId);
    const { id: contactId } = await findOrCreateContact(ctx.supabase, ctx.accountId, auditUserId, {
      phone,
      name: optionalText(body.contact_name, 200),
      email: optionalText(body.email, 320),
      company: optionalText(body.company, 200),
    });

    const { data: created, error } = await ctx.supabase.from('call_logs').insert({
      account_id: ctx.accountId,
      contact_id: contactId,
      user_id: auditUserId,
      provider,
      provider_call_id: providerCallId,
      status,
      outcome: optionalText(body.outcome, 120),
      summary: optionalText(body.summary),
      transcript: optionalText(body.transcript, 100000),
      duration_seconds: duration,
      started_at: startedAt,
      ended_at: endedAt,
      metadata,
    }).select('id, contact_id, provider, provider_call_id, status, outcome, summary, duration_seconds, started_at, ended_at, created_at').single();

    if (error || !created) {
      if (error?.code === '23505' && providerCallId) {
        const { data: duplicate } = await ctx.supabase.from('call_logs')
          .select('id, contact_id, provider, provider_call_id, status, outcome, summary, duration_seconds, started_at, ended_at, created_at')
          .eq('account_id', ctx.accountId).eq('provider', provider).eq('provider_call_id', providerCallId).maybeSingle();
        if (duplicate) return ok({ ...duplicate, duplicate: true }, 200);
      }
      console.error('[api/v1/calls] create error:', error);
      return fail('internal', 'Failed to save call record', 500);
    }

    if (created.summary || created.outcome) {
      const note = [
        'Voice call',
        created.outcome ? 'Outcome: ' + created.outcome : null,
        created.summary ?? null,
        'Status: ' + created.status,
        'Duration: ' + created.duration_seconds + ' seconds',
      ].filter(Boolean).join('\n');
      const { error: noteError } = await ctx.supabase.from('contact_notes').insert({
        account_id: ctx.accountId, contact_id: contactId, user_id: auditUserId, note_text: note,
      });
      if (noteError) console.warn('[api/v1/calls] call saved but contact note failed:', noteError);
    }
    return ok({ ...created, duplicate: false }, 201);
  } catch (err) {
    if (err instanceof ContactError) return fail('internal', err.message, err.status);
    return toApiErrorResponse(err);
  }
}
