export type Product = {
  code: string;
  name: string;
  uom: string;
  paise: number;
};
export type PriceRule = Product & { floor: number; maxBps: number };
export type Line = Product & { qty: number; net: number };
export const exceptions = [
  'Credit',
  'Special payment terms',
  'Custom product',
  'Free accessory',
  'Freight concession',
  'Special pricing',
] as const;
export type Proposal = {
  lines: Line[];
  bps: number;
  reason: string;
  exception: string;
  terms: string;
  gross: number;
  total: number;
  approval: boolean;
};
export class QuoteError extends Error {}
export const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
    paise / 100
  );
export function percent(input: unknown) {
  if (typeof input !== 'string' || !/^\d{1,2}(?:\.\d{1,2})?$/.test(input))
    throw new QuoteError(
      'Use a percentage below 100 with up to two decimal places.'
    );
  return Math.round(Number(input) * 100);
}
export function proposal(
  input: {
    lines: unknown;
    discount: unknown;
    reason: unknown;
    exception: unknown;
    terms: unknown;
  },
  rules: PriceRule[]
): Proposal {
  const bps = percent(input.discount);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const exception = input.exception,
    terms = typeof input.terms === 'string' ? input.terms.trim() : '';
  if (
    typeof exception !== 'string' ||
    (exception !== '' && !exceptions.some((e) => e === exception))
  )
    throw new QuoteError('Invalid exception.');
  if ((bps > 200 || exception || terms) && !reason)
    throw new QuoteError('Enter a reason for this request.');
  if (terms && !exception) throw new QuoteError('Select an exception type.');
  if (exception && !terms)
    throw new QuoteError('Describe the requested exception.');
  if (reason.length > 500 || terms.length > 1000)
    throw new QuoteError('Shorten your notes.');
  if (
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.length > 30
  )
    throw new QuoteError('Select between 1 and 30 products.');
  const seen = new Set<string>();
  let gross = 0,
    total = 0,
    approval = bps > 400 || !!exception || !!terms;
  const lines = input.lines.map((raw) => {
    const rule = rules.find((p) => p.code === raw?.code);
    if (!rule || seen.has(rule.code))
      throw new QuoteError('Select each available product only once.');
    seen.add(rule.code);
    const qty = raw.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000)
      throw new QuoteError(
        'Quantity must be a whole number between 1 and 10,000.'
      );
    const { code, name, uom, paise, floor, maxBps } = rule;
    if (
      !Number.isSafeInteger(paise * 10000) ||
      paise <= 0 ||
      !Number.isSafeInteger(floor) ||
      floor < 0 ||
      !Number.isInteger(maxBps) ||
      maxBps < 0
    )
      throw new QuoteError('Product pricing needs owner review.');
    const net = Math.round((paise * (10000 - bps)) / 10000);
    if (net < 1) throw new QuoteError('Invalid unit price.');
    if (net < floor)
      throw new QuoteError('Price outside permitted range. Contact the owner.');
    if (bps > maxBps) approval = true;
    gross += paise * qty;
    total += net * qty;
    if (!Number.isSafeInteger(gross))
      throw new QuoteError('Order total is too large.');
    return { code, name, uom, paise, qty, net };
  });
  return { lines, bps, reason, exception, terms, gross, total, approval };
}
export type Quote = {
  id: string;
  deal_id: string;
  contact_id: string;
  customer: string;
  author: string;
  author_name: string;
  revision: number;
  state: 'pending' | 'issuing' | 'issued' | 'rejected' | 'review';
  offer: Proposal;
  erp_name: string | null;
  created_at: string;
  valid_till: string | null;
  decision_note: string | null;
};
