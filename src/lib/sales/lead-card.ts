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

export function leadCard(input: LeadCardInput) {
  const context = input.customer_context;
  const buyer = identity(context?.contact_name) || identity(input.contact_name);
  const company = identity(context?.customer_name) || identity(input.company);
  const location = unique([clean(context?.city), clean(context?.state)]).join(', ');
  const people = unique([company, buyer, clean(context?.designation), location]);
  const title = clean(input.title);
  const generic = !title || phoneLike(title) ||
    /^(?:(?:phone|new|customer|sales|product)\s+)?(?:enquiry|inquiry|lead|opportunity)(?:\s*\(confirm\))?$/i.test(title) ||
    [buyer, company].some(v => !!v && v.toLowerCase() === title.toLowerCase());
  // Existing deal notes preserve the original enquiry; later follow-up notes
  // are appended. Keep the original request prominent and the latest sales
  // outcome separately visible. Never guess a product from a transcript.
  const raw = typeof input.enquiry_notes === 'string' ? input.enquiry_notes.trim() : '';
  const paragraphs = raw.split(/\r?\n\s*\r?\n/).map(clean).filter(Boolean);
  const substantive = paragraphs.find(v => !/^(?:call (?:completed|ended|received)|phone enquiry|new lead|no (?:summary|answer|response)|unknown|not recorded|n\/?a)[.! ]*$/i.test(v));
  const first = substantive ?? paragraphs[0] ?? '';
  const enquiry = limit(first, 300);
  const useEnquiryHeadline = generic && !!substantive;
  const heading = useEnquiryHeadline ? limit(first, 220) : generic ? 'Requirement to confirm' : title;
  const preview = useEnquiryHeadline ? '' : enquiry;
  const fullNotes = raw && clean(raw) !== (useEnquiryHeadline ? heading : preview) ? raw : null;
  const quote = input.quotation_state === undefined ? null :
    ({
      pending: 'Quote awaiting approval', issuing: 'Quote issuing',
      issued: 'Quote issued', rejected: 'Quote rejected', review: 'Quote needs review',
    } satisfies Record<QuotationState, string>)[input.quotation_state as QuotationState] ??
    (input.quotation_state === null ? 'No quotation yet' : null);
  return {
    heading, useEnquiryHeadline, people, preview, fullNotes, quote,
    phone: input.phone_opted_out_at ? null : input.phone,
  };
}
