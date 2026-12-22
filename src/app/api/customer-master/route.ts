import { createClient } from '@supabase/supabase-js';
import { requireRole, ForbiddenError, UnauthorizedError, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { documentId, erpMaster, MasterError } from '@/lib/customers/erp-master';

const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});
const uuid = (id: unknown): id is string =>
  typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const fail = (e: unknown) => {
  if (e instanceof ForbiddenError || e instanceof UnauthorizedError) return toErrorResponse(e);
  return reply({ error: e instanceof MasterError ? e.message : 'Customer master unavailable. Verify migration 078 and ERPNext read permissions.' }, e instanceof MasterError ? 400 : 503);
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
  const [customer, addresses] = await Promise.all([
    ctx.supabase.from('erp_customers').select('erpnext_customer_id,customer_name,fields,synced_at')
      .eq('account_id', ctx.accountId).eq('id', link.customer_id).single(),
    ctx.supabase.from('erp_customer_addresses').select('erpnext_address_id,fields,synced_at')
      .eq('account_id', ctx.accountId).eq('customer_id', link.customer_id)
      .order('erpnext_address_id').limit(25),
  ]);
  if (customer.error || !customer.data || addresses.error) throw Error('Unable to load customer');
  return {
    customer: customer.data, person: link, addresses: addresses.data ?? [],
    synced_at: link.synced_at,
  };
}

export async function GET(req: Request) {
  try {
    const ctx = await owner();
    const params = new URL(req.url).searchParams;
    const id = await readContact(ctx, params.get('contact'));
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
    if (body.expected !== previous) throw new MasterError('Customer link changed; reload before saving.');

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
      ? existing.addresses.map((a) => a.erpnext_address_id)
      : body.addresses ?? [];
    if (!Array.isArray(input) || input.length > 25)
      throw new MasterError('Enter at most 25 ERPNext address IDs.');
    const snapshot = await erpMaster(ctx.accountId).snapshot(
      customerId!, personId, input.map(documentId),
    );
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error } = await db.rpc('import_erp_customer', {
      p_account: ctx.accountId, p_actor: ctx.userId, p_contact: id, p_expected: previous,
      p_customer: snapshot.customer, p_person: snapshot.person, p_addresses: snapshot.addresses,
      p_replace_addresses: !refresh && previous === customerId,
    });
    if (error) throw Error('Failed to synchronize customer');
    return reply(await current(ctx, id));
  } catch (e) { return fail(e); }
}
