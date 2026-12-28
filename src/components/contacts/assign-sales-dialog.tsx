'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';

type Customer = { id: string; name: string };
type Employee = { id: string; full_name: string | null };
type AssignmentResult = {
  created: number;
  assigned: number;
  unchanged: number;
  skipped: number;
  issues: { contact_id: string; reason: string }[];
};

export function AssignSalesDialog({ customers, accountId, onClose, onAssigned }: {
  customers: Customer[];
  accountId: string;
  onClose: () => void;
  onAssigned: (completedIds: string[]) => void;
}) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AssignmentResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data, error } = await createClient().from('profiles').select('id,full_name')
          .eq('account_id', accountId).eq('account_role', 'agent').order('full_name');
        if (cancelled) return;
        if (error) throw error;
        setEmployees(data ?? []);
      } catch {
        if (!cancelled) setError('Could not load sales employees. Close and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [accountId]);

  async function assign() {
    if (!employeeId || savingRef.current || result) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const { data, error } = await createClient().rpc('assign_contacts_to_sales', {
        p_contact_ids: customers.map(c => c.id), p_employee_id: employeeId, p_note: note.trim().replace(/\s+/g, ' ') || null,
      });
      if (error) {
        setError(error.code === 'PGRST202' ? 'Customer assignment database update is missing. Ask the administrator to apply migration 091.' : (error.code === '22023' && error.message.includes('1 to 25 customers') ? 'Apply database migration 093 to assign up to 100 customers.' : error.message));
        return;
      }
      const outcome = data as AssignmentResult;
      setResult(outcome);
      const skipped = new Set(outcome.issues.map(issue => issue.contact_id));
      onAssigned(customers.filter(c => !skipped.has(c.id)).map(c => c.id));
      if (outcome.created + outcome.assigned > 0) toast.success('Customer assignments saved');
    } catch {
      setError('Could not confirm assignment. You can retry safely.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !savingRef.current) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign to salesperson</DialogTitle>
          <DialogDescription>Send {customers.length} selected customer{customers.length === 1 ? '' : 's'} to a salesperson’s work queue.</DialogDescription>
        </DialogHeader>
        {!result ? (
          <div className="space-y-4">
            <div className="max-h-28 overflow-y-auto rounded-md border border-border p-2 text-sm">
              {customers.map(c => <div key={c.id} className="py-0.5">{c.name}</div>)}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sales-employee" className="text-sm font-medium">Salesperson</label>
              <select id="sales-employee" value={employeeId} disabled={loading || saving}
                onChange={e => setEmployeeId(e.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
                <option value="">{loading ? 'Loading employees…' : 'Select salesperson'}</option>
                {employees.map(e => <option key={e.id} value={e.id}>{e.full_name || 'Unnamed employee'}</option>)}
              </select>
              {!loading && employees.length === 0 && !error && <p className="text-sm text-muted-foreground">Add an employee in Settings → Members first.</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sales-instructions" className="text-sm font-medium">Instructions (optional)</label>
              <textarea id="sales-instructions" value={note} maxLength={1000} disabled={saving}
                onChange={e => setNote(e.target.value)} rows={3} placeholder="e.g. Call and confirm product requirement"
                className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm" />
            </div>
            <p className="text-xs text-muted-foreground">Existing open leads will be reassigned to the selected employee, keeping their history and scheduled follow-ups. New leads are due now. No call or message is sent to the customer.</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm" role="status">
            <p><strong>{result.created}</strong> new leads created · <strong>{result.assigned}</strong> updated · <strong>{result.unchanged}</strong> already assigned</p>
            {result.skipped > 0 && <div>
              <p className="font-medium">{result.skipped} skipped</p>
              <ul className="max-h-48 overflow-y-auto space-y-1 text-muted-foreground">
                {result.issues.map(issue => <li key={issue.contact_id}>{customers.find(c => c.id === issue.contact_id)?.name ?? 'Customer'}: {issue.reason}</li>)}
              </ul>
            </div>}
          </div>
        )}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>{result ? 'Done' : 'Cancel'}</Button>
          {!result && <Button onClick={assign} disabled={!employeeId || loading || saving}>{saving ? 'Assigning…' : 'Assign customers'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
