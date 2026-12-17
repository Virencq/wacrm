import { describe, it, expect } from 'vitest';
import { proposal, exceptions, type Quote } from './pricing';
import { quotationERP, quoteDates, verifyDocument } from './erp';

const product = {
  code: 'OT',
  name: 'OT Table',
  paise: 14000000,
  uom: 'Nos',
  floor: 12000000,
  maxBps: 400,
};
const draft = {
  lines: [{ code: 'OT', qty: 1, net: 1 }],
  discount: '0',
  reason: '',
  exception: '',
  terms: '',
};
const quote = (discount: string, reason = '') =>
  proposal({ ...draft, discount, reason }, [product]);
describe('General INR price list', () => {
  it.each([
    ['0', 14000000, false],
    ['2', 13720000, false],
    ['2.01', 13718600, false],
    ['4', 13440000, false],
    ['4.01', 13438600, true],
  ])('%s%% recomputed from trusted price', (discount, total, approval) => {
    const p = quote(discount, 'Buyer requested');
    expect(p.total).toBe(total);
    expect(p.approval).toBe(approval);
    expect(p.lines[0]).not.toHaveProperty('floor');
    expect(p.lines[0]).not.toHaveProperty('maxBps');
  });
  it('checks the reason threshold, cap and confidential minimum', () => {
    expect(quote('2').approval).toBe(false);
    expect(() => quote('2.01', '  ')).toThrow(/reason/);
    expect(
      proposal({ ...draft, discount: '2' }, [{ ...product, maxBps: 150 }])
        .approval
    ).toBe(true);
    expect(() => quote('20', 'requested')).toThrow(/permitted/);
  });
  it.each(exceptions)(
    '%s requires approval even at full price',
    (exception) => {
      expect(
        proposal({ ...draft, exception, reason: 'asked', terms: 'Details' }, [
          product,
        ]).approval
      ).toBe(true);
    }
  );
  it('rejects malformed input, unknown products and duplicate lines', () => {
    for (const value of ['-1', '2.999', '1e1', '100', ''])
      expect(() => quote(value)).toThrow();
    for (const lines of [
      [],
      [...draft.lines, ...draft.lines],
      [{ code: 'OT', qty: 0 }],
      [{ code: 'unknown', qty: 1 }],
    ])
      expect(() => proposal({ ...draft, lines }, [product])).toThrow();
    expect(() =>
      proposal({ ...draft, terms: 'free accessory', reason: 'hidden' }, [
        product,
      ])
    ).toThrow();
  });
});
const env = {
  ...process.env,
  WACRM_ERP_ACCOUNT_ID: 'account',
  WACRM_ERP_COMPANY: 'Neway',
  WACRM_ERP_URL: 'https://erp.example.org',
  WACRM_ERP_PRICE_LIST: 'General',
  WACRM_QUOTE_KEY: 'test',
  WACRM_QUOTE_SECRET: 'test',
  WACRM_QUOTE_FORMAT: 'GST',
  WACRM_QUOTE_TERMS: 'Standard',
};
const request = {
  id: 'request',
  offer: quote('4', 'Asked'),
  customer: 'C1',
  valid_till: quoteDates().valid,
} as Quote;
const doc = {
  custom_wacrm_id: 'request',
  company: 'Neway',
  name: 'Q-1',
  quotation_to: 'Customer',
  party_name: 'C1',
  currency: 'INR',
  selling_price_list: 'General',
  valid_till: request.valid_till,
  terms: 'Standard',
  items: [
    { qty: 1, item_code: 'OT', rate: 134400, uom: 'Nos', amount: 134400 },
  ],
  taxes: [{ tax_amount: 100 }],
  total: 134400,
  grand_total: 134500,
};
describe('ERPNext quotation checks', () => {
  it('uses Indian day boundaries and 15 days validity', () => {
    expect(quoteDates(new Date('2026-12-31T18:30Z'))).toEqual({
      date: '2027-01-01',
      valid: '2027-01-16',
    });
  });
  it('refuses a different company, customer, extra discount, missing taxes or free items', () => {
    for (const changes of [
      { company: 'Other' },
      { party_name: 'Other' },
      { discount_amount: 100 },
      { taxes: [] },
      { items: [...doc.items, ...doc.items] },
    ])
      expect(() =>
        verifyDocument({ ...doc, ...changes }, request, 'Neway', 'General')
      ).toThrow();
    expect(() => quotationERP('other', env)).toThrow();
  });
  it('submits a matching draft only once', async () => {
    const requests: string[] = [];
    const erp = quotationERP('account', env, async (url, options) => {
      requests.push(String(url));
      expect(options?.redirect).toBe('error');
      return Response.json(
        requests.length === 1
          ? { data: { ...doc, docstatus: 0 } }
          : { message: { ...doc, docstatus: 1 } }
      );
    });
    expect(await erp.issue(request)).toBe('Q-1');
    expect(requests).toHaveLength(2);
  });
  it('stops before submission when ERPNext changes totals', async () => {
    let calls = 0;
    const erp = quotationERP('account', env, async () => {
      calls++;
      return Response.json({ data: { ...doc, docstatus: 0, total: 1 } });
    });
    await expect(erp.issue(request)).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
