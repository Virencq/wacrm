import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

/** AgentsOS calls this before outbound dialling and for inbound caller context. */
export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'deals:read');
    if (
      !ctx.scopes.includes('contacts:read') ||
      !ctx.scopes.includes('calls:read')
    )
      return fail('forbidden', 'Requires contacts:read and calls:read', 403);
    const phone = new URL(request.url).searchParams.get('phone');
    const tel = phone ? parseInternationalPhone(phone) : null;
    if (!tel)
      return fail(
        'bad_request',
        "'phone' must include + and country code (URL-encode +)",
        400
      );
    const { data, error } = await ctx.supabase.rpc('agentsos_contact_context', {
      a: ctx.accountId,
      tel: '+' + tel,
    });
    if (error)
      return fail(
        'unavailable',
        'CRM context unavailable; check migration 063',
        503
      );
    return ok(data);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
