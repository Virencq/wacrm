// Server-only ERPNext read adapter. Do not put these credentials in the browser.
type Row = Record<string, unknown>;
export class MasterError extends Error {}

export const CUSTOMER_FIELDS = [
  'name', 'customer_name', 'customer_type', 'customer_group', 'territory',
  'website', 'industry', 'market_segment', 'tax_id', 'tax_category',
  'gstin', 'gst_category', 'pan', 'default_currency', 'default_price_list',
  'payment_terms', 'customer_primary_contact', 'customer_primary_address',
  'disabled', 'modified',
] as const;
export const CONTACT_FIELDS = [
  'name', 'salutation', 'first_name', 'middle_name', 'last_name', 'designation',
  'department', 'company_name', 'email_id', 'phone', 'mobile_no',
  'is_primary_contact', 'is_billing_contact', 'modified',
] as const;
export const ADDRESS_FIELDS = [
  'name', 'address_title', 'address_type', 'address_line1', 'address_line2',
  'city', 'county', 'state', 'country', 'pincode', 'email_id', 'phone', 'fax',
  'gstin', 'gst_category', 'tax_category', 'is_primary_address',
  'is_shipping_address', 'disabled', 'modified',
] as const;

export function documentId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 255 ||
      /[\u0000-\u001f\u007f]/.test(value) || ['.', '..'].includes(value.trim()))
    throw new MasterError('Enter an exact ERPNext document ID.');
  return value.trim();
}
function record(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MasterError('Invalid ERPNext document response.');
  return value as Row;
}
function selectFields(doc: Row, fields: readonly string[]) {
  return Object.fromEntries(fields.filter((k) => Object.hasOwn(doc, k)).map((k) => {
    const v = doc[k];
    if (v !== null && typeof v !== 'number' && typeof v !== 'boolean' && typeof v !== 'string')
      throw new MasterError('Unexpected ERPNext field type.');
    return [k, v];
  }));
}
function linked(doc: Row, customer: string) {
  return Array.isArray(doc.links) && doc.links.some((v: unknown) => {
    const l = record(v);
    return l.link_doctype === 'Customer' && l.link_name === customer;
  });
}
function childRows(doc: Row, key: string, fields: readonly string[]) {
  if (doc[key] == null) return [];
  if (!Array.isArray(doc[key])) throw new MasterError('Invalid ERPNext contact details.');
  return doc[key].map((r: unknown) => selectFields(record(r), fields));
}
export function erpMaster(account: string, env = process.env, request = fetch) {
  const base = env.WACRM_ERP_URL;
  const key = env.WACRM_CUSTOMER_KEY ?? env.WACRM_QUOTE_KEY;
  const secret = env.WACRM_CUSTOMER_SECRET ?? env.WACRM_QUOTE_SECRET;
  if (!account || account !== env.WACRM_ERP_ACCOUNT_ID || !base || !key || !secret ||
      Boolean(env.WACRM_CUSTOMER_KEY) !== Boolean(env.WACRM_CUSTOMER_SECRET))
    throw new MasterError('Customer master setup incomplete. Ask the owner to configure ERPNext.');
  let origin: URL;
  try { origin = new URL(base); } catch { throw new MasterError('Invalid ERPNext URL.'); }
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw new MasterError('ERPNext requires HTTPS.');
  async function read(path: string) {
    const response = await request(new URL('/api/resource/' + path, origin), {
      headers: { Authorization: 'token ' + key + ':' + secret },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new MasterError('ERPNext record unavailable. Verify document ID and read permissions.');
    return record(await response.json()).data;
  }
  async function get(type: 'Customer' | 'Contact' | 'Address', id: string) {
    const doc = record(await read(type + '/' + encodeURIComponent(documentId(id))));
    if (doc.name !== id) throw new MasterError('ERPNext document identity mismatch.');
    return doc;
  }
  async function search(term: string) {
    const q = term.trim();
    if (q.length < 2 || q.length > 100 || /[%_]/.test(q))
      throw new MasterError('Enter at least two characters without wildcard symbols.');
    const params = new URLSearchParams({
      fields: JSON.stringify(['name', 'customer_name']),
      filters: JSON.stringify([['disabled', '=', 0]]),
      or_filters: JSON.stringify([['name', 'like', '%' + q + '%'], ['customer_name', 'like', '%' + q + '%']]),
      limit_page_length: '20', order_by: 'customer_name asc',
    });
    const data = await read('Customer?' + params);
    if (!Array.isArray(data) || data.length > 20) throw new MasterError('Unexpected ERPNext search result.');
    return data.map((item: unknown) => {
      const doc = record(item);
      return { name: documentId(doc.name), customer_name: documentId(doc.customer_name) };
    });
  }
  async function snapshot(customerId: string, contactId: string | null, additionalAddresses: string[]) {
    const customer = documentId(customerId);
    const raw = await get('Customer', customer);
    if (raw.disabled !== 0 && raw.disabled !== false && raw.disabled !== '0')
      throw new MasterError('ERPNext customer is disabled or status cannot be verified.');
    documentId(raw.customer_name);
    const addresses = [...new Set([
      ...additionalAddresses.map(documentId),
      ...(raw.customer_primary_address ? [documentId(raw.customer_primary_address)] : []),
    ])];
    if (addresses.length > 25) throw new MasterError('Import at most 25 addresses at a time.');
    let person = null;
    if (contactId) {
      const doc = await get('Contact', documentId(contactId));
      if (!linked(doc, customer)) throw new MasterError('ERPNext contact does not belong to this customer.');
      person = {
        ...selectFields(doc, CONTACT_FIELDS),
        email_ids: childRows(doc, 'email_ids', ['email_id', 'is_primary']),
        phone_nos: childRows(doc, 'phone_nos', ['phone', 'is_primary_phone', 'is_primary_mobile_no']),
      };
    }
    const addressDocs = [];
    // Sequential reads avoid flooding the factory ERP server.
    for (const id of addresses) {
      const doc = await get('Address', id);
      if (!linked(doc, customer)) throw new MasterError('ERPNext address does not belong to this customer.');
      addressDocs.push(selectFields(doc, ADDRESS_FIELDS));
    }
    return { customer: selectFields(raw, CUSTOMER_FIELDS), person, addresses: addressDocs };
  }
  return { search, snapshot };
}
