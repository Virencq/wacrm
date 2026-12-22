import { expect, it } from 'vitest';
import { quotationERP } from './erp';
const env: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  WACRM_ERP_ACCOUNT_ID: 'a', WACRM_ERP_COMPANY: 'Company',
  WACRM_ERP_PRICE_LIST: 'General Selling', WACRM_ERP_URL: 'https://erp.example.test',
  WACRM_QUOTE_KEY: 'key', WACRM_QUOTE_SECRET: 'secret',
  WACRM_QUOTE_FORMAT: 'Standard', WACRM_QUOTE_TERMS: 'Terms',
};
it('uses the verified ERPNext customer for multiple CRM contacts and keeps legacy lookup for unlinked contacts', async () => {
  const erp = quotationERP('a', env, async (input) => {
    const url = new URL(String(input));
    const filters = JSON.parse(url.searchParams.get('filters') || '[]');
    expect(filters[1]).toEqual(['disabled', '=', 0]);
    if (filters[0][0] === 'name') {
      expect(filters[0]).toEqual(['name', '=', 'CUST-1']);
      return Response.json({ data: [{ name: 'CUST-1' }] });
    }
    expect(filters[0]).toEqual(['custom_wacrm_contact_id', '=', 'legacy']);
    return Response.json({ data: [{ name: 'LEGACY' }] });
  });
  expect(await erp.customer('one', 'CUST-1')).toBe('CUST-1');
  expect(await erp.customer('two', 'CUST-1')).toBe('CUST-1');
  expect(await erp.customer('legacy', null)).toBe('LEGACY');
});
it('fails closed if ERPNext returns a different customer for a verified link', async () => {
  const erp = quotationERP('a', env, async () => Response.json({ data: [{ name: 'CUST-2' }] }));
  await expect(erp.customer('one', 'CUST-1')).rejects.toThrow(/one active ERPNext customer/);
});
