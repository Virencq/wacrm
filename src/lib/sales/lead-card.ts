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
type LeadCardInput = {
  title: string;
  contact_name: string | null;
  company: string | null;
  phone: string | null;
  phone_opted_out_at: string | null;
  enquiry_notes?: string | null;
  customer_context?: LeadCustomerContext | null;
  quotation_state?: QuotationState | null;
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
  const location = unique([clean(context?.city), clean(context?.state)]).join(', ');
  const people = unique([company, buyer, clean(context?.designation), location]);
  const title = clean(input.title);
  const recordedTitle = /^(?:AgentsOS call\s*#|(?:Price|Product) enquiry\s*·\s*Caller:)/i.test(title) || /\bCaller:/i.test(title);
  const generic = !title || phoneLike(title) || recordedTitle || title.length > 120 ||
    /^(?:(?:phone|new|customer|sales|product|price)\s+)?(?:enquiry|inquiry|lead|opportunity)(?:\s*\(confirm\))?$/i.test(title) ||
    [buyer, company].some(v => !!v && v.toLowerCase() === title.toLowerCase());
  const raw = typeof input.enquiry_notes === 'string' ? input.enquiry_notes.trim() : '';
  const paragraphs = raw.split(/\r?\n\s*\r?\n/).map(clean).filter(Boolean);
  const first = paragraphs.find(v => !/^(?:call (?:completed|ended|received)|phone enquiry|new lead|no (?:summary|answer|response)|unknown|not recorded|n\/?a)[.! ]*$/i.test(v)) ?? '';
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
  return {
    heading, useEnquiryHeadline: generic, people, preview, fullNotes, quote,
    phone: input.phone_opted_out_at ? null : input.phone,
  };
}
