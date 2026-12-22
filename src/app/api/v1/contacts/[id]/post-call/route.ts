import { createHash } from 'node:crypto';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { getContactById, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { isUuid } from '@/lib/api/v1/pagination';

// Stable note ID scoped to account, contact and external call event.
// Retries never append another note for the same call.
function noteId(accountId: string, contactId: string, eventId: string): string {
  const hex = createHash('sha256')
    .update(JSON.stringify(['agentsos-post-call-v1', accountId, contactId, eventId]))
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { id } = await params;
    if (!isUuid(id)) return fail('bad_request', 'Invalid contact ID', 400);
    if (!(await getContactById(ctx.supabase, ctx.accountId, id))) {
      return fail('not_found', 'Contact not found', 404);
    }
    const { data, error } = await ctx.supabase.from('custom_fields')
      .select('id,field_name,field_type,field_options')
      .eq('account_id', ctx.accountId).order('field_name');
    if (error) return fail('internal', 'Failed to read custom fields', 500);
    return ok(data ?? []);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const { id } = await params;
    if (!isUuid(id)) return fail('bad_request', 'Invalid contact ID', 400);
    const raw: unknown = await request.json().catch(() => null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail('bad_request', 'Request body must be an object', 400);
    }
    const body = raw as Record<string, unknown>;
    const eventId = body.event_id;
    if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 200) {
      return fail('bad_request', 'A stable event_id is required', 400);
    }
    const summary = body.summary;
    if (summary !== undefined &&
        (typeof summary !== 'string' || !summary.trim() || summary.length > 10000)) {
      return fail('bad_request', 'summary must contain 1–10000 characters', 400);
    }
    const fields = body.custom_fields ?? {};
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      return fail('bad_request', 'custom_fields must be an object', 400);
    }
    const pairs = Object.entries(fields);
    if (pairs.length > 50 || pairs.some(([key, value]) =>
      !isUuid(key) || typeof value !== 'string' || !value.trim() || value.length > 4000)) {
      return fail('bad_request', 'Invalid custom field IDs or values', 400);
    }
    if (summary === undefined && !pairs.length) {
      return fail('bad_request', 'No post-call information supplied', 400);
    }
    if (!(await getContactById(ctx.supabase, ctx.accountId, id))) {
      return fail('not_found', 'Contact not found', 404);
    }
    // API keys may use a privileged DB client: independently verify
    // ownership of every custom field before writing any values.
    if (pairs.length) {
      const { data, error } = await ctx.supabase.from('custom_fields')
        .select('id').eq('account_id', ctx.accountId)
        .in('id', pairs.map(([key]) => key));
      if (error) return fail('internal', 'Failed to validate custom fields', 500);
      const allowed = new Set((data ?? []).map(row => row.id));
      if (pairs.some(([key]) => !allowed.has(key))) {
        return fail('bad_request', 'Unknown custom field for this account', 400);
      }
    }
    // Resolve audit identity before any mutation. The two writes are
    // separately idempotent for retries with an identical event payload.
    const auditUserId = typeof summary === 'string'
      ? await resolveAuditUserId(ctx.supabase, ctx.accountId) : null;
    if (pairs.length) {
      const { error } = await ctx.supabase.from('contact_custom_values').upsert(
        pairs.map(([fieldId, value]) => ({
          contact_id: id, custom_field_id: fieldId, value: (value as string).trim(),
        })),
        { onConflict: 'contact_id,custom_field_id' }
      );
      if (error) return fail('internal', 'Failed to save custom fields', 500);
    }
    let savedNoteId: string | null = null;
    if (typeof summary === 'string' && auditUserId) {
      savedNoteId = noteId(ctx.accountId, id, eventId);
      const { error } = await ctx.supabase.from('contact_notes').upsert({
        id: savedNoteId, account_id: ctx.accountId, contact_id: id,
        user_id: auditUserId, note_text: summary.trim(),
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (error) return fail('internal', 'Failed to save call note', 500);
    }
    return ok({ contact_id: id, note_id: savedNoteId, updated_fields: pairs.length });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
