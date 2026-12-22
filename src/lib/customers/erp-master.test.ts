import { describe, expect, it } from 'vitest';
import { erpMaster } from './erp-master';
const env: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  WACRM_ERP_URL: 'https://erp.example.test', WACRM_ERP_ACCOUNT_ID: 'workspace', WACRM_CUSTOMER_KEY: 'key', WACRM_CUSTOMER_SECRET: 'secret' };
const links = [{ link_doctype: 'Customer', link_name: 'CUST-1' }];
const fixtures: Record<string, unknown> = {
  '/api/resource/Customer/CUST-1': { name: 'CUST-1', customer_name: 'Test Hospital', customer_type: 'Company', customer_group: 'Hospitals', territory: 'India', gstin: 'GST-FIXTURE', customer_primary_address: 'Billing', disabled: 0, internal_secret: 'not mirrored' },
  '/api/resource/Contact/Buyer': { name: 'Buyer', links, first_name: 'Buyer', designation: 'Purchase manager', phone_nos: [{ phone: '+919000000000', is_primary_phone: 1, owner: 'not mirrored' }] },
  '/api/resource/Contact/Other': { name: 'Other', links: [{ link_doctype: 'Customer', link_name: 'CUST-2' }] },
  '/api/resource/Address/Billing': { name: 'Billing', links, address_title: 'Hospital', city: 'Bhiwani', state: 'Haryana', is_primary_address: 1 },
  '/api/resource/Address/Shipping': { name: 'Shipping', links, city: 'Delhi', is_shipping_address: 1 },
  '/api/resource/Address/Foreign': { name: 'Foreign', links: [] },
};
function make(overrides: Record<string, unknown> = {}) {
  return erpMaster('workspace', env, async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://erp.example.test');
    expect(init?.redirect).toBe('error');
    expect(init?.method).toBeUndefined();
    const d = { ...fixtures, ...overrides }[url.pathname];
    return d ? Response.json({ data: d }) : new Response(null, { status: 404 });
  });
}
describe('verified ERPNext customer master', () => {
  it('imports ERPNext field names, verified person and multiple deduplicated addresses without unrelated metadata', async () => {
    const result = await make().snapshot('CUST-1', 'Buyer', ['Billing', 'Shipping']);
    expect(result.customer.customer_name).toBe('Test Hospital');
    expect(result.customer.gstin).toBe('GST-FIXTURE');
    expect(result.customer).not.toHaveProperty('internal_secret');
    expect(result.person?.phone_nos).toEqual([{ phone: '+919000000000', is_primary_phone: 1 }]);
    expect(result.addresses.map((a) => a.name)).toEqual(['Billing', 'Shipping']);
  });
  it('does not guess the contact person', async () => {
    expect((await make().snapshot('CUST-1', null, [])).person).toBeNull();
  });
  it('rejects unbound workspaces, other parties and disabled or mismatched customers', async () => {
    expect(() => erpMaster('another', env)).toThrow(/setup incomplete/);
    await expect(make().snapshot('CUST-1', 'Other', [])).rejects.toThrow(/does not belong/);
    await expect(make().snapshot('CUST-1', null, ['Foreign'])).rejects.toThrow(/does not belong/);
    await expect(make({ '/api/resource/Customer/CUST-1': { name: 'CUST-1', customer_name: 'Test', disabled: 1 } }).snapshot('CUST-1', null, [])).rejects.toThrow(/disabled/);
    await expect(make({ '/api/resource/Customer/CUST-1': { name: 'CUST-2', disabled: 0 } }).snapshot('CUST-1', null, [])).rejects.toThrow(/identity mismatch/);
  });
});
