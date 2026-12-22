import { createClient } from '@supabase/supabase-js';
import { requireRole, ForbiddenError, UnauthorizedError, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { documentId, erpMaster, MasterError } from '@/lib/customers/erp-master';
import { normalizeCustomerCapture } from '@/lib/customers/customer-capture';

const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});
const uuid = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const fail = (e: unknown) => {
  if (e instanceof ForbiddenError || e instanceof UnauthorizedError) return toErrorResponse(e);
  return reply({ error: e instanceof MasterError ? e.message : 'Customer master unavailable. Verify migration 079 and ERPNext read permissions.' }, e instanceof MasterError ? 400 : 503);
};
async function owner() {
  const ctx = await requireRole('owner');
  if (ctx.role !== 'owner') throw new ForbiddenError();
  if (!checkRateLimit('erp-customer:' + ctx.userId, { limit: 40, windowMs: 60000 }).success)
    throw new MasterError('Too many customer requests. Wait a minute.');
  return ctx;
}
type Context = Awaited<ReturnType<typeof owner>>;
async function readContact(ctx: Context, id: unknown) {
  if (!uuid(id)) throw new MasterError('Invalid contact ID.');
  const { data, error } = await ctx.supabase.from('contacts').select('id')
    .eq('account_id', ctx.accountId).eq('id', id).maybeSingle();
  if (error || !data) throw new ForbiddenError();
  return id;
}
async function current(ctx: Context, id: string) {
  const { data: link, error } = await ctx.supabase.from('erp_customer_contacts')
    .select('customer_id,erpnext_contact_id,fields,synced_at')
    .eq('account_id', ctx.accountId).eq('contact_id', id).maybeSingle();
  if (error) throw Error('Unable to load customer link');
  if (!link) return { customer: null, person: null, addresses: [], synced_at: null };
  const customer=await ctx.supabase.from('erp_customers').select('id,erpnext_customer_id,customer_name,fields,synced_at')
    .eq('account_id',ctx.accountId).eq('id',link.customer_id).single();
  if (customer.error || !customer.data) throw Error('Unable to load customer');
  let addressQuery=ctx.supabase.from('erp_customer_addresses').select('id,erpnext_address_id,source_contact_id,fields,synced_at')
    .eq('account_id',ctx.accountId).eq('customer_id',link.customer_id);
  if (customer.data.erpnext_customer_id) addressQuery=addressQuery.not('erpnext_address_id','is',null);
  else addressQuery=addressQuery.eq('source_contact_id',id);
  const addresses=await addressQuery.order('id').limit(25);
  if (addresses.error) throw Error('Unable to load customer addresses');
  return {
    customer: customer.data, person: link, addresses: addresses.data ?? [],
    synced_at: link.synced_at ?? customer.data.synced_at,
  };
}

export async function GET(req: Request) {
  try {
    const ctx = await owner();
    const params = new URL(req.url).searchParams;
    const id = await readContact(ctx, params.get('contact'));
    const mergeSearch = params.get('merge_search');
    if (mergeSearch !== null) {
      const existing = await current(ctx,id);
      if (!existing.customer || existing.customer.erpnext_customer_id) throw new MasterError('Only a draft may be merged.');
      const term=mergeSearch.trim();
      if (term.length<2 || term.length>100 || /[%_]/.test(term)) throw new MasterError('Enter at least two company name characters without wildcards.');
      const { data: matches, error }=await ctx.supabase.from('erp_customers')
        .select('id,customer_name,erpnext_customer_id').eq('account_id',ctx.accountId).is('merged_into',null)
        .neq('id',existing.customer.id).ilike('customer_name','%'+term+'%').order('customer_name').limit(25);
      if (error) throw Error('Customer search failed');
      if (!matches?.length) return reply({ matches: [] });
      const locations=await ctx.supabase.from('erp_customer_addresses').select('customer_id,fields')
        .eq('account_id',ctx.accountId).in('customer_id',matches.map((m)=>m.id)).limit(250);
      if (locations.error) throw Error('Address lookup failed');
      return reply({matches:matches.map((m)=>({...m,locations:[...new Set((locations.data??[])
        .filter(a=>a.customer_id===m.id).map(a=>[a.fields.city,a.fields.state,a.fields.country].filter(Boolean).join(', ')).filter(Boolean))]}))});
    }
    const search = params.get('search');
    if (search !== null) return reply({ matches: await erpMaster(ctx.accountId).search(search) });
    return reply(await current(ctx, id));
  } catch (e) { return fail(e); }
}

export async function POST(req: Request) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site' ||
        req.headers.get('content-type')?.split(';')[0] !== 'application/json')
      throw new ForbiddenError();
    const ctx = await owner();
    const body = await req.json().catch(() => null);
    const id = await readContact(ctx, body?.contact);
    const existing = await current(ctx, id);
    const previous = existing.customer?.erpnext_customer_id ?? null;
    const previousId=existing.customer?.id ?? null;
    if (body.expected_customer !== previousId || body.expected !== previous) throw new MasterError('Customer link changed; reload before saving.');

    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    if (body.action === 'draft') {
      if (previous) throw new MasterError('Edit the verified customer in ERPNext.');
      let captured;
      try { captured=normalizeCustomerCapture(body.customer_capture,true); } catch { throw new MasterError('Invalid customer fields.'); }
      const { error }=await db.rpc('save_customer_draft',{p_account:ctx.accountId,p_actor:ctx.userId,p_contact:id,p_capture:captured,p_expected_customer:previousId});
      if (error) throw Error('Draft save failed');
      return reply(await current(ctx,id));
    }
    if (body.action === 'merge') {
      if (!previousId || previous || !uuid(body.target) || body.target===previousId)
        throw new MasterError('Choose a distinct destination for the current draft.');
      const { error }=await db.rpc('merge_customer_drafts',{p_account:ctx.accountId,p_actor:ctx.userId,p_source:previousId,p_target:body.target});
      if (error) throw new MasterError('Merge refused. Reload and verify both customers; only drafts may be merged here.');
      return reply(await current(ctx,id));
    }
    const refresh = body.action === 'refresh';
    if (!refresh && body.action !== 'link') throw new MasterError('Invalid customer action.');
    if (refresh && !previous) throw new MasterError('Link a customer before refreshing.');
    const customerId = refresh ? previous : documentId(body.customer);
    // Refresh never changes the customer/contact relationship. When linking,
    // the owner explicitly supplies the ERPNext contact ID if one is known.
    const personId = refresh
      ? existing.person?.erpnext_contact_id ?? null
      : body.person ? documentId(body.person) : null;
    const input = refresh
      ? existing.addresses.map((a) => a.erpnext_address_id).filter((id): id is string=>typeof id==='string')
      : body.addresses ?? [];
    if (!Array.isArray(input) || input.length > 25)
      throw new MasterError('Enter at most 25 ERPNext address IDs.');
    const snapshot = await erpMaster(ctx.accountId).snapshot(
      customerId!, personId, input.map(documentId),
    );
    const { error } = await db.rpc('import_erp_customer', {
      p_account: ctx.accountId, p_actor: ctx.userId, p_contact: id, p_expected: previous,
      p_customer: snapshot.customer, p_person: snapshot.person, p_addresses: snapshot.addresses,
      p_replace_addresses: !refresh && previous === customerId, p_expected_customer: previousId,
    });
    if (error) throw Error('Failed to synchronize customer');
    return reply(await current(ctx, id));
  } catch (e) { return fail(e); }
}
