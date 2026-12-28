export const CONTACT_SELECTION_LIMIT = 100;
export type SelectedCustomer = { id: string; name: string };
type ContactIdentity = { id: string; name?: string | null; company?: string | null; phone?: string | null };

export function customerSelectionLabel(c: ContactIdentity): SelectedCustomer {
  return { id: c.id, name: [...new Set([c.company || c.name, c.phone].filter(Boolean))].join(' · ') || 'Customer' };
}

// Selection survives pagination. A page toggle adds only if the entire page fits.
export function toggleCustomerPage(current: Map<string, SelectedCustomer>, page: SelectedCustomer[]): Map<string, SelectedCustomer> {
  if (!page.length) return current;
  const next = new Map(current);
  if (page.every(c => current.has(c.id))) {
    page.forEach(c => next.delete(c.id));
  } else {
    const additions = page.filter(c => !current.has(c.id));
    if (next.size + additions.length > CONTACT_SELECTION_LIMIT) return current;
    additions.forEach(c => next.set(c.id, c));
  }
  return next;
}

export function toggleCustomer(current: Map<string, SelectedCustomer>, customer: SelectedCustomer): Map<string, SelectedCustomer> {
  const next = new Map(current);
  if (next.has(customer.id)) next.delete(customer.id);
  else if (next.size < CONTACT_SELECTION_LIMIT) next.set(customer.id, customer);
  else return current;
  return next;
}

export type OpenDealAssignment = { contact_id: string | null; assigned_to: string | null };
export type EmployeeName = { id: string; full_name: string | null };

export function summarizeAssignments(deals: OpenDealAssignment[], employees: EmployeeName[]): Record<string, string> {
  const names = new Map(employees.map(e => [e.id, e.full_name?.trim() || 'Unnamed employee']));
  const grouped = new Map<string, { count: number; labels: Set<string> }>();
  for (const deal of deals) {
    if (!deal.contact_id) continue;
    const group = grouped.get(deal.contact_id) ?? { count: 0, labels: new Set<string>() };
    group.count++;
    group.labels.add(deal.assigned_to ? names.get(deal.assigned_to) ?? 'Employee unavailable' : 'Unassigned');
    grouped.set(deal.contact_id, group);
  }
  return Object.fromEntries([...grouped].map(([id, group]) => [
    id, [...group.labels].join(', ') + (group.count > 1 ? ` (${group.count} leads)` : ''),
  ]));
}
