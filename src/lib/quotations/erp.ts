import { QuoteError, type PriceRule, type Quote } from './pricing';

type Row = Record<string, unknown>;
const row = (v: unknown): Row => {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new QuoteError('Invalid ERPNext response.');
  return v as Row;
};
const required = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim())
    throw new QuoteError(
      'Missing ERPNext field. Check quotation configuration.'
    );
  return v.trim();
};
const paise = (v: unknown) => {
  if (
    (typeof v !== 'number' && typeof v !== 'string') ||
    String(v).trim() === '' ||
    !Number.isFinite(Number(v)) ||
    Number(v) < 0 ||
    Math.abs(Math.round(Number(v) * 100) - Number(v) * 100) > 0.0001
  )
    throw new QuoteError('Invalid ERPNext price or limit.');
  return Math.round(Number(v) * 100);
};
export function quoteDates(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const until = new Date(date + 'T00:00:00Z');
  until.setUTCDate(until.getUTCDate() + 15);
  return { date, valid: until.toISOString().slice(0, 10) };
}
export function verifyDocument(
  doc: Row,
  q: Quote,
  company: string,
  list: string
) {
  if (
    doc.custom_wacrm_id !== q.id ||
    doc.company !== company ||
    doc.party_name !== q.customer ||
    doc.quotation_to !== 'Customer' ||
    doc.currency !== 'INR' ||
    doc.selling_price_list !== list ||
    doc.valid_till !== q.valid_till ||
    Number(doc.discount_amount ?? 0) !== 0 ||
    !Array.isArray(doc.items) ||
    doc.items.length !== q.offer.lines.length ||
    paise(doc.total) !== q.offer.total
  )
    throw new QuoteError('ERPNext quotation requires reconciliation.');
  const keys = new Set<string>();
  for (const raw of doc.items) {
    const item = row(raw),
      line = q.offer.lines.find((l) => l.code === item.item_code);
    if (
      !line ||
      keys.has(line.code) ||
      line.uom !== item.uom ||
      Number(item.qty) !== line.qty ||
      paise(item.rate) !== line.net ||
      paise(item.amount) !== line.net * line.qty ||
      Number(item.is_free_item ?? 0) !== 0
    )
      throw new QuoteError('ERPNext changed the quotation lines.');
    keys.add(line.code);
  }
  if (
    !Array.isArray(doc.taxes) ||
    !doc.taxes.length ||
    paise(doc.grand_total) < q.offer.total ||
    doc.taxes.some((t) => Number(row(t).tax_amount) < 0)
  )
    throw new QuoteError('ERPNext tax or total mismatch.');
}
export function quotationERP(
  account: string,
  env = process.env,
  request = fetch
) {
  const company = env.WACRM_ERP_COMPANY,
    list = env.WACRM_ERP_PRICE_LIST,
    base = env.WACRM_ERP_URL,
    key = env.WACRM_QUOTE_KEY,
    secret = env.WACRM_QUOTE_SECRET,
    format = env.WACRM_QUOTE_FORMAT,
    terms = env.WACRM_QUOTE_TERMS;
  if (
    !account ||
    account !== env.WACRM_ERP_ACCOUNT_ID ||
    !company ||
    !list ||
    !base ||
    !key ||
    !secret ||
    !format ||
    !terms
  )
    throw new QuoteError(
      'Quotation setup incomplete. Ask the owner to connect ERPNext.'
    );
  const origin = new URL(base);
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw new QuoteError('ERPNext requires HTTPS.');
  async function call(path: string, body?: Row) {
    const res = await request(new URL('/api/' + path, origin), {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'token ' + key + ':' + secret,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok)
      throw new QuoteError(
        'ERPNext request failed. Check setup and document status.'
      );
    return res;
  }
  async function query(type: string, fields: string[], filters: unknown[][]) {
    const args = new URLSearchParams({
      filters: JSON.stringify(filters),
      fields: JSON.stringify(fields),
      limit_page_length: '501',
      order_by: 'name asc',
    });
    const values = row(
      await (
        await call('resource/' + encodeURIComponent(type) + '?' + args)
      ).json()
    ).data;
    if (!Array.isArray(values) || values.length > 500)
      throw new QuoteError('Review ERPNext list size and permissions.');
    return values.map(row);
  }
  async function catalog(): Promise<PriceRule[]> {
    const today = quoteDates().date;
    const prices = await query(
      'Item Price',
      [
        'item_code',
        'item_name',
        'uom',
        'price_list_rate',
        'currency',
        'valid_from',
        'valid_upto',
        'customer',
        'batch_no',
        'custom_wacrm_max_discount',
        'custom_wacrm_floor',
      ],
      [
        ['price_list', '=', list],
        ['selling', '=', 1],
      ]
    );
    const seen = new Set<string>();
    const rules: PriceRule[] = [];
    for (const p of prices) {
      if (
        p.customer ||
        p.batch_no ||
        p.currency !== 'INR' ||
        (p.valid_from && String(p.valid_from) > today) ||
        (p.valid_upto && String(p.valid_upto) < today)
      )
        continue;
      const code = required(p.item_code);
      if (seen.has(code))
        throw new QuoteError(
          'Multiple active prices for one item. Ask the owner to correct the list.'
        );
      seen.add(code);
      const price = paise(p.price_list_rate),
        floor = paise(p.custom_wacrm_floor),
        maxBps = paise(p.custom_wacrm_max_discount);
      if (!price || !floor || floor > price || maxBps > 400)
        throw new QuoteError(
          'Ask the owner to check product limits in ERPNext.'
        );
      rules.push({
        code,
        name: required(p.item_name || code),
        uom: required(p.uom),
        paise: price,
        floor,
        maxBps,
      });
    }
    if (!rules.length)
      throw new QuoteError('No current general INR selling prices.');
    return rules;
  }
  async function customer(contact: string, linkedCustomer?: string | null) {
    const matches = await query(
      'Customer',
      ['name'],
      [
        linkedCustomer
          ? ['name', '=', linkedCustomer]
          : ['custom_wacrm_contact_id', '=', contact],
        ['disabled', '=', 0],
      ]
    );
    if (matches.length !== 1 || (linkedCustomer && matches[0].name !== linkedCustomer))
      throw new QuoteError(
        'Owner must link this contact to one active ERPNext customer.'
      );
    return required(matches[0].name);
  }
  async function existing(q: Quote) {
    const found = await query(
      'Quotation',
      ['name'],
      [
        ['custom_wacrm_id', '=', q.id],
        ['company', '=', company],
      ]
    );
    if (found.length !== 1)
      throw new QuoteError(
        'No unique ERPNext quotation found. Check ERPNext before retrying.'
      );
    const doc = row(
      row(
        await (
          await call(
            'resource/Quotation/' + encodeURIComponent(required(found[0].name))
          )
        ).json()
      ).data
    );
    verifyDocument(doc, q, company!, list!);
    return doc;
  }
  async function issue(q: Quote) {
    const { date, valid } = quoteDates();
    if (valid !== q.valid_till)
      throw new QuoteError(
        'The quotation date changed. Review before issuing.'
      );
    const custom = q.offer.terms
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('\n', '<br>');
    const draft = row(
      row(
        await (
          await call('resource/Quotation', {
            custom_wacrm_id: q.id,
            quotation_to: 'Customer',
            party_name: q.customer,
            company,
            currency: 'INR',
            selling_price_list: list,
            transaction_date: date,
            valid_till: valid,
            ignore_pricing_rule: 1,
            terms: terms + (custom ? '<p>' + custom + '</p>' : ''),
            items: q.offer.lines.map((l) => ({
              item_code: l.code,
              qty: l.qty,
              uom: l.uom,
              price_list_rate: l.paise / 100,
              rate: l.net / 100,
              discount_amount: (l.paise - l.net) / 100,
            })),
          })
        ).json()
      ).data
    );
    verifyDocument(draft, q, company!, list!);
    if (
      draft.docstatus !== 0 ||
      draft.terms !== terms + (custom ? '<p>' + custom + '</p>' : '')
    )
      throw new QuoteError('Check ERPNext draft terms.');
    const submitted = row(
      row(
        await (await call('method/frappe.client.submit', { doc: draft })).json()
      ).message
    );
    verifyDocument(submitted, q, company!, list!);
    if (submitted.docstatus !== 1 || submitted.name !== draft.name)
      throw new QuoteError('ERPNext submission not confirmed.');
    return required(submitted.name);
  }
  async function pdf(q: Quote) {
    const doc = await existing(q);
    if (doc.docstatus !== 1 || !q.erp_name || doc.name !== q.erp_name)
      throw new QuoteError('Only submitted quotations can be downloaded.');
    const result = await call(
      'method/frappe.utils.print_format.download_pdf?' +
        new URLSearchParams({
          doctype: 'Quotation',
          name: q.erp_name,
          format: format!,
          no_letterhead: '0',
        })
    );
    if (!result.headers.get('content-type')?.includes('application/pdf'))
      throw new QuoteError('PDF unavailable.');
    return result.body;
  }
  async function missing(q: Quote) {
    return (
      (await query('Quotation', ['name'], [['custom_wacrm_id', '=', q.id]]))
        .length === 0
    );
  }
  return { catalog, customer, existing, issue, pdf, missing };
}
