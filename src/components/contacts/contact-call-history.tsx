'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { formatCallTime, formatCallDuration } from '@/lib/sales/call-format';
import { signedInRunLink } from '@/lib/sales/run-link';

type Call = {
  id: string;
  provider: string;
  status: string;
  outcome: string | null;
  summary: string | null;
  duration_seconds: number;
  started_at: string | null;
  created_at: string;
  agentsos_link: string | null;
};
export function ContactCallHistory({
  accountId,
  contactId,
  onUpdated,
}: {
  accountId: string;
  contactId: string;
  onUpdated: () => void;
}) {
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [optedOut, setOptedOut] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    const db = createClient();
    Promise.all([
      db
        .from('call_logs')
        .select(
          'id,provider,status,outcome,summary,duration_seconds,started_at,created_at,agentsos_link'
        )
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(30),
      db
        .from('contacts')
        .select('phone_opted_out_at')
        .eq('account_id', accountId)
        .eq('id', contactId)
        .single(),
    ])
      .then(([history, contact]) => {
        if (!active) return;
        setError(!!history.error || !!contact.error);
        if (!history.error && !contact.error) {
          setCalls(history.data as Call[]);
          setOptedOut(contact.data.phone_opted_out_at as string | null);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [accountId, contactId, version]);

  async function optOut() {
    setSaving(true);
    try {
      const { error: err } = await createClient().rpc('sales_phone_opt_out', {
        p_contact: contactId,
      });
      if (err) throw err;
      toast.success('Phone opt-out recorded');
      setConfirm(false);
      setVersion((v) => v + 1);
      onUpdated();
    } catch {
      toast.error('Could not record phone opt-out');
    } finally {
      setSaving(false);
    }
  }

  if (error)
    return (
      <p className="text-muted-foreground text-sm">
        Call history unavailable. Verify migration 063.{' '}
        <button className="underline" onClick={() => setVersion((v) => v + 1)}>
          Retry
        </button>
      </p>
    );
  if (!calls)
    return (
      <p className="text-muted-foreground text-sm">Loading call history…</p>
    );

  return (
    <div className="space-y-3">
      {optedOut ? (
        <p className="rounded-lg border border-red-500/40 p-3 text-sm font-medium text-red-500">
          Phone opt-out recorded. Do not place outbound calls.
        </p>
      ) : (
        <div className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
          <span>
            {confirm
              ? 'Confirm this customer asked not to receive calls.'
              : 'No phone opt-out recorded'}
          </span>
          {confirm ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirm(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={optOut} disabled={saving}>
                {saving ? 'Saving…' : 'Confirm opt-out'}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirm(true)}
            >
              Record opt-out
            </Button>
          )}
        </div>
      )}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Recent calls</h3>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setVersion((v) => v + 1)}
        >
          Refresh
        </Button>
      </div>
      {calls.length === 0 ? (
        <p className="text-muted-foreground text-sm">No call results yet.</p>
      ) : (
        calls.map((call) => {
          const link = signedInRunLink(call.agentsos_link);
          return (
            <article
              key={call.id}
              className="border-border space-y-1 rounded-lg border p-3"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-sm font-medium capitalize">
                  {call.provider} · {call.status.replaceAll('_', ' ')}
                </span>
                <span className="text-muted-foreground text-xs">
                  {formatCallTime(call.started_at ?? call.created_at)}
                </span>
              </div>
              <p className="text-muted-foreground text-xs capitalize">
                {call.outcome?.replaceAll('_', ' ') || 'No outcome'} ·{' '}
                {formatCallDuration(call.duration_seconds)}
              </p>
              {call.summary && (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {call.summary}
                </p>
              )}
              {link && (
                <a
                  className="text-primary text-xs underline"
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open recording and transcript in AgentsOS
                </a>
              )}
            </article>
          );
        })
      )}
      {calls.length === 30 && (
        <p className="text-muted-foreground text-xs">
          Showing latest 30 calls.
        </p>
      )}
    </div>
  );
}
