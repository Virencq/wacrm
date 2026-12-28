import { describe, expect, it } from 'vitest';
import { CONTACT_SELECTION_LIMIT, customerSelectionLabel, toggleCustomer, toggleCustomerPage, summarizeAssignments, type SelectedCustomer } from './sales-selection';

const customer = (n: number): SelectedCustomer => ({ id: String(n), name: 'Customer ' + n });

describe('contact selection across pages', () => {
  it('retains selections from different pages, then clears only the selected page', () => {
    const first = customer(1), second = customer(2);
    const a = toggleCustomer(new Map(), first);
    const b = toggleCustomerPage(a, [second]);
    expect([...b.keys()]).toEqual(['1','2']);
    expect([...toggleCustomerPage(b, [second]).keys()]).toEqual(['1']);
  });
  it('does not silently select a partial page or exceed the RPC batch limit', () => {
    const full = Array.from({ length: CONTACT_SELECTION_LIMIT }, (_, i) => customer(i));
    const selected = toggleCustomerPage(new Map(), full);
    expect(selected.size).toBe(CONTACT_SELECTION_LIMIT);
    expect(toggleCustomer(selected, customer(90))).toBe(selected);
    expect(toggleCustomerPage(selected, [customer(90), customer(91)])).toBe(selected);
    expect(toggleCustomerPage(selected, full).size).toBe(0);
  });
  it('uses customer identity and avoids repeating a phone-only name', () => {
    expect(customerSelectionLabel({ id:'1', name:'1234', phone:'1234' }).name).toBe('1234');
  });
});

describe('open lead salesperson summaries', () => {
  it('shows the assigned employee, unassigned leads and multiple active deals', () => {
    expect(summarizeAssignments([
      { contact_id:'1', assigned_to:'a' },
      { contact_id:'2', assigned_to:null },
      { contact_id:'3', assigned_to:'a' },
      { contact_id:'3', assigned_to:'b' },
      { contact_id:'4', assigned_to:'unknown' },
    ], [{ id:'a', full_name:'Kamal' }, { id:'b', full_name:'Priti' }])).toEqual({
      '1':'Kamal','2':'Unassigned','3':'Kamal, Priti (2 leads)','4':'Employee unavailable',
    });
  });
});
