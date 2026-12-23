'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

type Review = {
  id: string;
  reason: string;
  competitor: string | null;
  requested_by: string;
  deals: { title: string; value: number; currency: string } | null;
};
type Entry = {
  id: string;
  kind: string;
  actor: string | null;
  subject: string | null;
  created_at: string;
};

export function CompanyProtection({ accountId }: { accountId: string }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [events, setEvents] = useState<Entry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [overdue, setOverdue] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Checking requests…');
  const [error, setError] = useState('');
  const [readFailure, setReadFailure] = useState('');
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const token = ++revision.current;
    const db = createClient();
    try {
      const [queue, log, people, policy] = await Promise.all([
        db
          .from('loss_reviews')
          .select(
            'id,deal_id,reason,competitor,requested_by'
          )
          .eq('account_id', accountId)
          .order('created_at')
          .limit(25),
        db
          .from('protection_events')
          .select('id,kind,actor,subject,created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: false })
          .limit(30),
        db
          .from('profiles')
          .select('user_id,full_name')
          .eq('account_id', accountId),
        db
          .from('protection_policy')
          .select('hours')
          .eq('account_id', accountId)
          .maybeSingle(),
      ]);
      if (token !== revision.current) return;
      const checks = [
        ['Loss reviews', queue.error], ['Protection events', log.error],
        ['Team profiles', people.error], ['Overdue policy', policy.error],
      ] as const;
      const failed = checks.filter(([, err]) => err);
      if (failed.length || !queue.data || !log.data || !people.data) {
        throw new Error(failed.map(([label, err]) => `${label}: ${err?.code || 'unavailable'}`).join('; ') || 'Incomplete database response');
      }
      // Avoid PostgREST's relationship cache for the loss-review → deal join.
      // Both reads remain account-scoped and subject to the owner's existing RLS.
      const dealIds = [...new Set(queue.data.map(row => row.deal_id))];
      const dealRows = dealIds.length
        ? await db.from('deals').select('id,title,value,currency').eq('account_id', accountId).in('id', dealIds)
        : null;
      if (token !== revision.current) return;
      if (dealRows?.error) throw new Error('Reviewed deals: ' + (dealRows.error.code || 'unavailable'));
      const byId = new Map<string, Review['deals']>(dealRows?.data?.map(row => [row.id, { title: row.title, value: row.value, currency: row.currency }]));
      setReadFailure('');
      setOverdue(policy.data?.hours ?? 0);
      setReviews(queue.data.map(row => ({ id: row.id, reason: row.reason, competitor: row.competitor, requested_by: row.requested_by, deals: byId.get(row.deal_id) ?? null })));
      setEvents(log.data);
      setNames(
        Object.fromEntries(people.data.map((p) => [p.user_id, p.full_name]))
      );
      setNotice(
        queue.data.length === 25
          ? '25 or more loss requests'
          : queue.data.length + ' loss requests'
      );
    } catch (err) {
      if (token === revision.current) {
        setNotice('Review unavailable · expand to diagnose');
        setReadFailure(err instanceof Error ? err.message : 'Database request failed');
        setReviews([]);
        setEvents([]);
        setOverdue(null);
      }
    }
  }, [accountId]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 60000);
    return () => {
      clearInterval(timer);
    };
  }, [refresh]);
  async function changePolicy(hours: number) {
    if (
      busy ||
      !window.confirm(
        hours
          ? 'Return overdue leads to the owner, including existing overdue work? Related agent chats can also transfer.'
          : 'Stop automatic overdue transfers?'
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      const result = await createClient().rpc('set_overdue_policy', {
        p_hours: hours,
      });
      if (result.error) throw result.error;
    } catch {
      setError(
        'Could not update. Check that the database scheduler is enabled.'
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  async function decide(id: string, approve: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await createClient().rpc('resolve_loss', {
        p_review: id,
        p_approve: approve,
      });
      if (result.error) throw result.error;
    } catch {
      setError(
        'Could not confirm the decision. Check the current lead assignment and review history.'
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <details className="bg-card rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Company Protection · {notice}
        {events.some(
          (e) => e.kind.includes('blocked') || e.kind.includes('shared')
        ) && ' · Recent message flags'}
      </summary>
      <div className="mt-4 space-y-3">
        <p>
          <Link className="underline" href="/settings?tab=members">
            Manage company name, team and work transfers
          </Link>{' '}
          · Revoke their softphone, email and other external access separately.
        </p>
        {overdue !== null && (
          <label>
            Return overdue leads to owner
            <select
              className="bg-background ml-2 rounded border p-1"
              disabled={busy}
              value={overdue}
              onChange={(e) => void changePolicy(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              {[24, 48, 72, 168].map((h) => (
                <option key={h} value={h}>
                  After {h} hours
                </option>
              ))}
            </select>
          </label>
        )}
        {readFailure && <p role="alert" className="text-destructive">Could not load protection data ({readFailure}). Check the deployed database permissions, migration 071 and schema cache. No review actions are available until the data loads.</p>}
        {error && <p role="alert">{error}</p>}
        {reviews.map((r) => (
          <div
            className="flex flex-wrap items-center gap-2 border-t pt-3"
            key={r.id}
          >
            <div className="mr-auto">
              <strong>{r.deals?.title}</strong> · {r.deals?.currency}{' '}
              {r.deals?.value?.toLocaleString('en-IN')}
              <p>
                {names[r.requested_by] || r.requested_by} · {r.reason}{' '}
                {r.competitor}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void decide(r.id, false)}
            >
              Dismiss request
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void decide(r.id, true)}
            >
              Approve loss
            </Button>
          </div>
        ))}
        <div className="flex items-center justify-between">
          <strong>Latest 30 events</strong>
          <Button variant="outline" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
        <p className="text-muted-foreground">
          Message flags are indicators to review. Check the conversation before
          drawing conclusions.
        </p>
        <ol className="max-h-80 overflow-auto">
          {events.map((e) => (
            <li key={e.id} className="border-t py-2 break-words">
              {e.kind} · {e.actor ? names[e.actor] || e.actor : 'System'} ·{' '}
              {new Date(e.created_at).toLocaleString('en-IN')}
              <div className="text-muted-foreground text-xs">{e.subject}</div>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
