// Display the actual deal requirement before phone identity. Notes are
// recorded context, not an inferred product, quantity or purchase decision.
export type LeadCustomerContext = {
  customer_name?: string | null;
  contact_name?: string | null;
  customer_type?: string | null;
  designation?: string | null;
  city?: string | null;
  state?: string | null;
  verified?: boolean | null;
};
export type QuotationState = 'pending' | 'issuing' | 'issued' | 'rejected' | 'review';
export type LastIssuedQuote = { total_paise: number | null; issued_at: string | null; valid_till: string | null };
export type LatestCall = { summary: string | null; at: string | null; duration_seconds?: number | null; status?: string | null };
type LeadCardInput = {
  title: string;
  contact_name: string | null;
  company: string | null;
  phone: string | null;
  phone_opted_out_at: string | null;
  enquiry_notes?: string | null;
  customer_context?: LeadCustomerContext | null;
  quotation_state?: QuotationState | null;
  last_issued_quote?: LastIssuedQuote | null;
  latest_call?: LatestCall | null;
  last_follow_up_at?: string | null;
  follow_up_at?: string | null;
  bucket?: number;
};

const clean = (value?: string | null) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const phoneLike = (value: string) =>
  /^[+\d().\s-]+$/.test(value) && value.replace(/\D/g, '').length >= 7;
const identity = (value?: string | null) => {
  const name = clean(value);
  return name && !phoneLike(name) ? name : '';
};
function unique(parts: string[]) {
  return parts.filter((v, i) => v && parts.findIndex(p => p.toLowerCase() === v.toLowerCase()) === i);
}
const limit = (value: string, length: number) =>
  value.length > length ? value.slice(0, length).trimEnd() + '…' : value;

// AgentOS may have saved a complete call note as the deal title. Extract
// caller wording for display while keeping the original notes available.
function callerText(value: string) {
  const caller = /\bCaller:\s*/i.exec(value);
  if (!caller && /^AgentsOS call\s*#/i.test(value)) return '';
  let text = caller ? value.slice(caller.index + caller[0].length) : value;
  text = text.split(/\b(?:Recording and transcript|No agent reply in transcript|Review before follow-up)\b|https?:\/\//i)[0];
  return clean(text).replace(/[ ·]+$/, '');
}

function suggestedProduct(text: string) {
  // Only use a bounded product phrase after an explicit request.
  // The caller's wording is still subject to confirmation.
  const match = /\b(?:purchasing|buying|buy|looking for|need|requires?)\s+(?:an?\s+|the\s+)?([a-z][a-z -]{1,65}\b(?:table|light|actuator)s?)(?=[.,!?;]|$)/i.exec(text);
  if (!match) return '';
  const product = clean(match[1]);
  return product.charAt(0).toUpperCase() + product.slice(1);
}

export function leadCard(input: LeadCardInput) {
  const context = input.customer_context;
  const buyer = identity(context?.contact_name) || identity(input.contact_name);
  const company = identity(context?.customer_name) || identity(input.company);
  const city = clean(context?.city);
  const location = unique([city, clean(context?.state)]).join(', ');
  const missingCustomer = [!company ? 'Company' : '', !city ? 'City' : ''].filter(Boolean);
  const people = unique([company, buyer, clean(context?.designation), location, clean(context?.customer_type)]);
  const title = clean(input.title);
  const recordedTitle = /^(?:AgentsOS call\s*#|(?:Price|Product) enquiry\s*·\s*Caller:)/i.test(title) || /\bCaller:/i.test(title);
  const generic = !title || phoneLike(title) || recordedTitle || title.length > 120 ||
    /^(?:(?:phone|new|customer|sales|product|price)\s+)?(?:enquiry|inquiry|lead|opportunity)(?:\s*\(confirm\))?$/i.test(title) ||
    [buyer, company].some(v => !!v && v.toLowerCase() === title.toLowerCase());
  const raw = typeof input.enquiry_notes === 'string' ? input.enquiry_notes.trim() : '';
  const paragraphs = raw.split(/\r?\n\s*\r?\n/).map(clean).filter(Boolean);
  const ownerInstruction = paragraphs.filter(v => v.startsWith('Owner instruction: ')).at(-1)?.slice('Owner instruction: '.length) ?? '';
  const first = paragraphs.find(v => !v.startsWith('Owner instruction: ') && !/^(?:call (?:completed|ended|received)|phone enquiry|new lead|no (?:summary|answer|response)|unknown|not recorded|n\/?a)[.! ]*$/i.test(v)) ?? '';
  const source = recordedTitle ? title : first;
  const previewText = source ? callerText(source) : '';
  const suggestion = generic ? suggestedProduct(previewText) : '';
  const heading = generic
    ? (suggestion ? suggestion + ' (confirm)' : 'Requirement to confirm')
    : title;
  const preview = limit(previewText, 190);
  const fullNotes = recordedTitle && raw && clean(raw) !== title
    ? input.title + '\n\n' + raw
    : raw || (recordedTitle ? input.title : '');
  const quote = input.quotation_state === undefined ? null :
    ({
      pending: 'Quote awaiting approval', issuing: 'Quote issuing',
      issued: 'Quote issued', rejected: 'Quote rejected', review: 'Quote needs review',
    } satisfies Record<QuotationState, string>)[input.quotation_state as QuotationState] ??
    (input.quotation_state === null ? 'No quotation yet' : null);
  const latestCall = clean(input.latest_call?.summary);
  const callSummary = latestCall ? limit(callerText(latestCall), 280) : '';
  const recordedAt = [input.latest_call?.at, input.last_follow_up_at]
    .filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const issued = input.last_issued_quote;
  const quoteTotal = typeof issued?.total_paise === 'number' && Number.isSafeInteger(issued.total_paise) && issued.total_paise >= 0
    ? issued.total_paise : null;
  const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  let quoteExpiry: { label: string; tone: 'expired' | 'urgent' } | null = null;
  if (typeof issued?.valid_till === 'string' && /^\d{4}-\d{2}-\d{2}/.test(issued.valid_till)) {
    const validDate = issued.valid_till.slice(0, 10);
    const diffDays = Math.round((Date.parse(validDate + 'T00:00:00Z') - Date.parse(istToday + 'T00:00:00Z')) / 86_400_000);
    if (diffDays < 0) quoteExpiry = { label: 'Expired', tone: 'expired' };
    else if (diffDays === 0) quoteExpiry = { label: 'Expires today', tone: 'urgent' };
    else if (diffDays <= 3) quoteExpiry = { label: `Expires in ${diffDays}d`, tone: 'urgent' };
  }
  const staleDays = recordedAt
    ? Math.max(0, Math.floor((Date.now() - Date.parse(recordedAt)) / 86_400_000))
    : null;
  // Guidance only; never automatically issue a quotation.
  const requestText = callSummary || previewText;
  const asksForQuote = /\b(?:send|arrange|prepare|share|provide|need|request(?:ed|s)?|want|require(?:s)?|looking for)\b[^.!?]{0,65}\b(?:quotation|quote|pricing|price list)\b/i.test(requestText)
    && !/\b(?:don't|do not|not|no)\s+(?:\w+\s+){0,3}(?:quotation|quote|pricing|price list)\b/i.test(requestText);
  const nextAction = input.phone_opted_out_at ? 'Do not call. Review permitted follow-up with owner.'
    : input.quotation_state === 'pending' ? 'Check owner approval before promising a price.'
    : input.quotation_state === 'issuing' || input.quotation_state === 'review' ? 'Check quotation status before sending.'
    : input.quotation_state === 'rejected' ? 'Review owner feedback before revising the quotation.'
    : input.quotation_state === 'issued' ? 'Follow up on the quotation and confirm purchase timeline.'
    : asksForQuote ? 'Confirm product requirement and prepare quotation.'
    : generic ? 'Confirm product requirement and missing customer details.'
    : input.bucket === 0 ? 'Contact customer and record the outcome.'
    : input.follow_up_at ? 'Contact customer at the scheduled time.'
    : 'Confirm requirement and schedule the next step.';
  return {
    heading, useEnquiryHeadline: generic && !!preview, people, missingCustomer, preview, fullNotes, quote, ownerInstruction,
    callSummary, recordedAt, staleDays, quoteTotal, quoteValidTill: issued?.valid_till ?? null, quoteExpiry, nextAction,
    phone: input.phone_opted_out_at ? null : input.phone,
  };
}
