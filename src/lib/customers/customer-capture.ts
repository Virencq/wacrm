// Field names match the Frappe Customer, Contact and Address DocTypes.
// AI captures are always draft observations, never verified ERP data.
export const customerFields = [
  'customer_name','customer_type','customer_group','territory','website','industry',
  'market_segment','gstin','gst_category','pan','tax_id','tax_category',
] as const;
export const commercialFields = ['default_currency','default_price_list','payment_terms'] as const;
export const personFields = [
  'full_name','salutation','first_name','middle_name','last_name','designation','department','email_id',
] as const;
export const addressFields = [
  'address_title','address_type','address_line1','address_line2','city','county','state',
  'country','pincode','gstin','gst_category','tax_category','email_id','phone',
] as const;
type Fields = Record<string, string | null>;
export type CustomerCapture = { customer: Fields; contact: Fields; address: Fields };
const object = (value: unknown): Record<string, unknown> => {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid customer field group.');
  return value as Record<string, unknown>;
};
function fields(value: unknown, allowed: readonly string[], manual: boolean): Fields {
  let source: Record<string, unknown>;
  try { source=object(value); } catch (e) { if (manual) throw e; return {}; }
  const out: Fields = {};
  for (const key of allowed) {
    if (!Object.hasOwn(source,key)) continue;
    const raw = source[key];
    if (raw == null) { if (manual) out[key]=null; continue; }
    if (typeof raw !== 'string' || raw.length > 255 || /[\u0000-\u001f\u007f]/.test(raw)) {
      if (manual) throw new Error('Invalid customer field.');
      continue;
    }
    const clean=raw.trim();
    if (key === 'customer_type' && clean && !['Company','Individual','Partnership'].includes(clean)) {
      if (manual) throw new Error('Invalid customer type.');
      continue;
    }
    if (clean) out[key]=clean;
    else if (manual) out[key]=null;
  }
  return out;
}

export function normalizeCustomerCapture(input: unknown, manual = false): CustomerCapture {
  let root: Record<string, unknown>;
  try { root=object(input); } catch(e) { if (manual) throw e; root={}; }
  return {
    customer: fields(root.customer, manual ? [...customerFields,...commercialFields] : customerFields,manual),
    contact: fields(root.contact,personFields,manual),
    address: fields(root.address,addressFields,manual),
  };
}
export function captureSalesEvent(body: Record<string, unknown>): CustomerCapture {
  const explicit=normalizeCustomerCapture(body.customer_capture);
  const legacy=normalizeCustomerCapture({
    customer:{ customer_name:body.company },
    contact:{ full_name:body.name,email_id:body.email },
    address:{ city:body.city,state:body.state },
  });
  return {
    customer:{...legacy.customer,...explicit.customer},
    contact:{...legacy.contact,...explicit.contact},
    address:{...legacy.address,...explicit.address},
  };
}
