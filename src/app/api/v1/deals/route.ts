import { requireApiKey } from '@/lib/auth/api-context';
import { okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  keysetFilter,
  buildPage,
  isUuid,
} from '@/lib/api/v1/pagination';

/** Machine-readable CRM queue (not a dialling campaign). */
export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'deals:read');
    if (!ctx.scopes.includes('contacts:read'))
      return fail('forbidden', 'Requires contacts:read', 403);
    const url = new URL(request.url);
    const contact = url.searchParams.get('contact_id');
    const due = url.searchParams.get('due');
    if (contact && !isUuid(contact))
      return fail('bad_request', 'Invalid contact_id', 400);
    if (due !== null && due !== 'true')
      return fail('bad_request', 'due must be true', 400);
    const { limit, cursor } = parseListParams(request);
    // Inner contact join and explicit account filter protect against legacy
    // cross-account relationships; do not expose raw unrelated foreign rows.
    let query = ctx.supabase
      .from('deals')
      .select(
        'id,title,status,contact_id,assigned_to,follow_up_at,created_at,updated_at,contact:contacts!inner(id,name,phone,company,phone_opted_out_at)'
      )
      .eq('account_id', ctx.accountId)
      .eq('contact.account_id', ctx.accountId)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);
    if (contact) query = query.eq('contact_id', contact);
    if (due === 'true')
      query = query
        .lte('follow_up_at', new Date().toISOString())
        .is('contact.phone_opted_out_at', null)
        .neq('contact.phone', '');
    const keyset = keysetFilter(cursor);
    if (keyset) query = query.or(keyset);
    const { data, error } = await query;
    if (error)
      return fail(
        'unavailable',
        'CRM sales queue unavailable; check migration 063',
        503
      );
    const { items, nextCursor } = buildPage(data ?? [], limit);
    return okList(items, nextCursor);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
