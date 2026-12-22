import { createClient } from '@supabase/supabase-js';
import {
  requireRole,
  ForbiddenError,
  UnauthorizedError,
  toErrorResponse,
} from '@/lib/auth/account';
import { checkRateLimit } from '@/lib/rate-limit';
import { proposal, QuoteError, type Quote } from '@/lib/quotations/pricing';
import { quotationERP, quoteDates } from '@/lib/quotations/erp';

const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const fail = (e: unknown) =>
  e instanceof ForbiddenError || e instanceof UnauthorizedError
    ? toErrorResponse(e)
    : json(
        {
          error:
            e instanceof QuoteError
              ? e.message
              : 'Quotation service unavailable. Check the request history before retrying.',
        },
        e instanceof QuoteError ? 400 : 503
      );
const uuid = (id: unknown): id is string =>
  typeof id === 'string' &&
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
async function access() {
  const ctx = await requireRole('agent');
  if (ctx.role !== 'owner' && ctx.role !== 'agent') throw new ForbiddenError();
  if (
    !checkRateLimit('quotes:' + ctx.userId, { limit: 60, windowMs: 60000 })
      .success
  )
    throw new QuoteError('Too many requests. Wait a minute.');
  return ctx;
}
// Resolve the new master link through the caller's assignment-scoped RPC.
async function quoteCustomer(ctx: Awaited<ReturnType<typeof access>>, contact: string) {
  const { data, error } = await ctx.supabase.rpc('crm_erp_customer', { p_contact: contact });
  if (error || (data !== null && typeof data !== 'string'))
    throw new QuoteError('Customer master unavailable. Verify migration 078.');
  return quotationERP(ctx.accountId).customer(contact, data);
}
export async function GET(req: Request) {
  try {
    const ctx = await access(),
      params = new URL(req.url).searchParams;
    if (params.get('prices') === '1') {
      const rules = await quotationERP(ctx.accountId).catalog();
      return json({
        products: rules.map(({ code, name, uom, paise }) => ({
          code,
          name,
          uom,
          paise,
        })),
      });
    }
    const id = params.get('pdf');
    if (id) {
      if (!uuid(id)) throw new QuoteError('Invalid quotation.');
      const { data, error } = await ctx.supabase
        .from('quotation_requests')
        .select('*')
        .eq('account_id', ctx.accountId)
        .eq('id', id)
        .eq('state', 'issued')
        .single();
      if (error || !data) throw new ForbiddenError();
      return new Response(
        await quotationERP(ctx.accountId).pdf(data as Quote),
        {
          headers: {
            'Cache-Control': 'private, no-store',
            'Content-Type': 'application/pdf',
            'Content-Disposition':
              'attachment; filename="Quotation-' + id + '.pdf"',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    }
    const deal = params.get('deal');
    if (deal && !uuid(deal)) throw new QuoteError('Invalid deal.');
    const page = Number(params.get('page') ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > 10000)
      throw new QuoteError('Invalid page.');
    let query = ctx.supabase
      .from('quotation_requests')
      .select('*')
      .eq('account_id', ctx.accountId);
    if (deal) query = query.eq('deal_id', deal);
    if (params.get('pending') === '1')
      query = query.in('state', ['pending', 'issuing', 'review']);
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id')
      .range(page * 25, page * 25 + 25);
    if (error || !data)
      throw new QuoteError('Cannot read quotations. Verify migration 067.');
    const history = {
      quotes: data.slice(0, 25),
      more: data.length > 25,
      owner: ctx.role === 'owner',
    };
    if (!deal) return json(history);
    const { data: record, error: missing } = await ctx.supabase
      .from('deals')
      .select('title,contact_id,status')
      .eq('account_id', ctx.accountId)
      .eq('id', deal)
      .single();
    if (missing || !record) throw new ForbiddenError();
    try {
      if (record.status !== 'open' || !record.contact_id)
        throw new QuoteError('An open deal with a customer is required.');
      const erp = quotationERP(ctx.accountId);
      const [prices, customer] = await Promise.all([
        erp.catalog(),
        quoteCustomer(ctx, record.contact_id),
      ]);
      return json({
        ...history,
        title: record.title,
        customer,
        products: prices.map(({ code, name, uom, paise }) => ({
          code,
          name,
          uom,
          paise,
        })),
      });
    } catch (e) {
      return json({
        ...history,
        title: record.title,
        setup: e instanceof QuoteError ? e.message : 'ERPNext unavailable.',
      });
    }
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    if (
      req.headers.get('sec-fetch-site') === 'cross-site' ||
      req.headers.get('content-type')?.split(';')[0] !== 'application/json'
    )
      throw new ForbiddenError();
    const ctx = await access(),
      a = ctx.accountId;
    const body = await req.json().catch(() => null);
    if (!body || !uuid(body.id)) throw new QuoteError('Invalid request.');
    const owner = ctx.role === 'owner';
    const creating = body.action === 'create';
    if (!creating && !owner) throw new ForbiddenError();
    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    const table = () => db.from('quotation_requests');
    const { data: actor, error: actorError } = await ctx.supabase
      .from('profiles')
      .select('id,full_name,email')
      .eq('account_id', a)
      .eq('user_id', ctx.userId)
      .single();
    if (!actor || actorError) throw new ForbiddenError();

    const find = async () => {
      const { data, error } = await ctx.supabase
        .from('quotation_requests')
        .select('*')
        .eq('account_id', a)
        .eq('id', body.id)
        .single();
      if (!data || error) throw new ForbiddenError();
      return data as Quote;
    };
    const old = creating ? null : await find();
    const decision = {
      decided_by: ctx.userId,
      decided_at: new Date().toISOString(),
    };
    if (old && (body.action === 'reject' || body.action === 'close_failed')) {
      if (body.action === 'close_failed') {
        if (old.state !== 'review' || !(await quotationERP(a).missing(old)))
          throw new QuoteError(
            'An ERPNext document may exist. Reconcile it before closing.'
          );
      } else if (old.state !== 'pending')
        throw new QuoteError('Request is no longer pending.');
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (!note || note.length > 500)
        throw new QuoteError('Give a rejection reason.');
      const { error } = await table()
        .update({ ...decision, state: 'rejected', decision_note: note })
        .eq('account_id', a)
        .eq('id', old.id)
        .eq('state', old.state)
        .select('id')
        .single();
      if (error) throw new QuoteError('Request changed. Refresh history.');
      return json({ state: 'rejected' });
    }
    const erp = quotationERP(a);
    const finalize = async (q: Quote, name: string) => {
      const { error } = await db.rpc('finish_quotation', {
        p_account: a,
        p_id: q.id,
        p_name: name,
        p_valid: q.valid_till,
      });
      if (error)
        throw new QuoteError(
          'Check the existing ERPNext quotation before retrying.'
        );
      return json({ state: 'issued', name });
    };
    if (
      old &&
      body.action === 'reconcile' &&
      ['issuing', 'review'].includes(old.state)
    ) {
      const doc = await erp.existing(old);
      if (doc.docstatus !== 1 || typeof doc.name !== 'string')
        throw new QuoteError(
          'Check the ERPNext draft. Submission is not confirmed.'
        );
      return await finalize(old, doc.name);
    }
    if (old && (body.action !== 'approve' || old.state !== 'pending'))
      throw new QuoteError('Request is no longer pending.');
    const dealId = old?.deal_id ?? body.deal;
    if (!uuid(dealId)) throw new QuoteError('Invalid deal.');
    const { data: deal, error: missing } = await ctx.supabase
      .from('deals')
      .select('contact_id,assigned_to,title')
      .eq('id', dealId)
      .eq('account_id', a)
      .eq('status', 'open')
      .single();
    if (
      missing ||
      !deal?.contact_id ||
      (!owner && actor.id !== deal.assigned_to)
    )
      throw new ForbiddenError();
    if (old && old.contact_id !== deal.contact_id)
      throw new QuoteError('Contact changed. Reject and revise.');
    const [rules, customer] = await Promise.all([
      erp.catalog(),
      quoteCustomer(ctx, deal.contact_id),
    ]);
    const input = old
      ? { ...old.offer, discount: (old.offer.bps / 100).toFixed(2) }
      : body;
    const offer = proposal(input, rules);
    if (
      customer !== (old?.customer ?? body.customer) ||
      offer.lines.some(
        (l, i) =>
          l.paise !== input.lines[i].paise || l.uom !== input.lines[i].uom
      )
    )
      throw new QuoteError(
        'Customer or price changed. Refresh and create a new revision.'
      );
    const valid_till = quoteDates().valid;
    let quote: Quote;
    if (!old) {
      if (!Number.isSafeInteger(body.revision) || body.revision < 1)
        throw new QuoteError('Invalid revision.');
      const { data: latest, error: readError } = await table()
        .select('revision')
        .eq('account_id', a)
        .eq('deal_id', dealId)
        .order('revision', { ascending: false })
        .limit(1);
      if (readError || (latest?.[0]?.revision ?? 0) + 1 !== body.revision)
        throw new QuoteError('A newer revision exists. Refresh history.');
      const state = offer.approval ? 'pending' : 'issuing';
      const { data, error } = await table()
        .insert({
          id: body.id,
          account_id: a,
          deal_id: dealId,
          contact_id: deal.contact_id,
          customer,
          author: ctx.userId,
          author_name: actor.full_name || actor.email,
          revision: body.revision,
          offer,
          state,
          valid_till: state === 'pending' ? null : valid_till,
        })
        .select('*')
        .single();
      if (error || !data)
        throw new QuoteError(
          'An existing request may be in progress. Refresh history.'
        );
      if (state === 'pending') return json({ state });
      quote = data as Quote;
    } else {
      const { data, error } = await table()
        .update({ ...decision, state: 'issuing', valid_till })
        .eq('account_id', a)
        .eq('id', old.id)
        .eq('state', 'pending')
        .select('*')
        .single();
      if (error || !data)
        throw new QuoteError('Another decision was already recorded.');
      quote = data as Quote;
    }
    try {
      return await finalize(quote, await erp.issue(quote));
    } catch {
      await table()
        .update({ state: 'review' })
        .eq('account_id', a)
        .eq('id', quote.id)
        .eq('state', 'issuing');
      throw new QuoteError(
        'Issue not confirmed. Owner must reconcile this request with ERPNext before another revision.'
      );
    }
  } catch (e) {
    return fail(e);
  }
}
