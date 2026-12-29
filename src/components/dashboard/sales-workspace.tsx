'use client';

import { formatCallTime } from '@/lib/sales/call-format';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { DealForm } from '@/components/pipelines/deal-form';
import { createClient } from '@/lib/supabase/client';
import { signedInRunLink } from '@/lib/sales/run-link';
import { leadCard } from '@/lib/sales/lead-card';
import { rupees } from '@/lib/quotations/pricing';
import type { Deal, PipelineStage } from '@/types';

import { MyLeads, type LeadFilter, type PersonalQueue } from './my-leads';
import { Catalogue } from './catalogue';
type Filter = LeadFilter | 'unassigned';
type QueueItem = {
  id: string;
  title: string;
  contact_name: string | null;
  company?: string | null;
  phone: string | null;
  assigned_to?: string | null;
  assignee?: string | null;
  stage: string | null;
  follow_up_at: string | null;
  agentsos_link: string | null;
  phone_opted_out_at: string | null;
  enquiry_notes?: string | null;
  last_note?: string | null;
  last_issued_quote?: { total_paise: number | null; issued_at: string | null; valid_till: string | null } | null;
};

const OUTCOMES = [
  'No answer',
  'Busy / Switch off',
  'Call failed / disconnected',
  'Callback requested',
  'Interested',
  'Quotation requested',
  'Negotiation',
  'Order confirmed',
  'Not interested',
  'Wrong number',
  'Other',
] as const;

const NO_NOTE_OUTCOMES = new Set(['No answer', 'Busy / Switch off', 'Call failed / disconnected']);
const NEXT_DUE_REQUIRED = new Set([
  'No answer',
  'Busy / Switch off',
  'Call failed / disconnected',
  'Callback requested',
  'Interested',
  'Quotation requested',
  'Negotiation',
]);
const LOSS_REASONS = [
  'Price',
  'Delivery time',
  'Bought elsewhere',
  'No budget / delayed',
  'Product mismatch',
  'Other',
] as const;

function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function quickCallbackValue(kind: '2h' | 'tomorrow' | '2d' | 'mon'): string {
  const d = new Date();
  if (kind === '2h') {
    d.setHours(d.getHours() + 2);
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  } else if (kind === 'tomorrow') {
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
  } else if (kind === '2d') {
    d.setDate(d.getDate() + 2);
    d.setHours(11, 0, 0, 0);
  } else {
    const daysToMon = (8 - d.getDay()) % 7 || 7;
    d.setDate(d.getDate() + daysToMon);
    d.setHours(11, 0, 0, 0);
  }
  return toLocalInputValue(d);
}
type Member = {
  id: string;
  name: string;
  open: number;
  due: number;
  unscheduled: number;
  won: number;
  completed: number;
};
type Activity = {
  id: string;
  actor_name: string | null;
  kind: string;
  created_at: string;
  detail: {
    title?: string;
    note?: string;
    previous_due?: string;
    next_due?: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  };
};
type QuoteSummary = { pending: number; review: number; staff: { quotes: number; net: number }[] };
type Overview = {
  open: number;
  due: number;
  unscheduled: number;
  unassigned: number;
  won: number;
  lost: number;
  calls: number | null;
  queue_total: number;
  queue: QueueItem[];
  team: Member[];
  activity: Activity[];
};
const PAGE_SIZE = 25;
const fmt = formatCallTime;

function ActivityLine({ event }: { event: Activity }) {
  const changed =
    event.kind === 'changed'
      ? Object.keys(event.detail.before ?? {})
          .filter((k) => event.detail.before?.[k] !== event.detail.after?.[k])
          .map(
            (k) =>
              ({
                assigned_to: 'assignee',
                status: 'status',
                stage_id: 'stage',
                follow_up_at: 'follow-up date',
              })[k] ?? k
          )
          .join(', ')
      : '';
  const label =
    event.kind === 'changed'
      ? 'Changed ' + changed
      : event.kind === 'created'
        ? 'Created deal'
        : event.kind === 'deleted'
          ? 'Deleted deal'
          : event.kind === 'follow_up_completed'
            ? 'Completed follow-up'
            : 'Rescheduled follow-up';
  return (
    <li className="border-border/60 border-b py-2 last:border-0">
      <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
        <span>
          <strong>{event.actor_name || 'Integration / system'}</strong> ·{' '}
          {label}
        </span>
        <span className="text-muted-foreground text-xs">
          {fmt(event.created_at)}
        </span>
      </div>
      {event.detail.title && (
        <p className="text-muted-foreground text-xs">{leadCard({ title: event.detail.title, contact_name: null, company: null, phone: null, phone_opted_out_at: null }).heading}</p>
      )}
      {event.detail.note && (
        <p className="mt-1 text-sm break-words whitespace-pre-wrap">
          {event.detail.note}
        </p>
      )}
      {event.detail.next_due && (
        <p className="text-muted-foreground text-xs">
          Next: {fmt(event.detail.next_due)}
        </p>
      )}
    </li>
  );
}

export function SalesWorkspace({
  accountId,
  manager,
  owner = false,
  name,
  days,
  initialFilter = 'all',
  heading,
}: {
  accountId: string;
  manager: boolean;
  owner?: boolean;
  name?: string | null;
  days: number;
  initialFilter?: Filter;
  heading?: string;
}) {
  const supabase = createClient();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [teamUnavailable, setTeamUnavailable] = useState(false);
  const [hotCount, setHotCount] = useState<number | null>(null);
  const [quoteSummary, setQuoteSummary] = useState<QuoteSummary | null>(null);
  const [personal, setPersonal] = useState<PersonalQueue | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [action, setAction] = useState<{
    item: QueueItem;
    kind: 'complete' | 'reschedule';
  } | null>(null);
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState('');
  const [lossReason, setLossReason] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);
  const nextDueRequired = !!action && (action.kind === 'reschedule' || (!manager && NEXT_DUE_REQUIRED.has(outcome)));
  const validationMessage = !action ? '' :
    !manager && !outcome ? 'Select a conversation outcome to save.' :
    !manager && outcome === 'Not interested' && !lossReason ? 'Choose a loss reason.' :
    !note.trim() && (manager || !NO_NOTE_OUTCOMES.has(outcome)) ? 'Enter outcome notes.' :
    nextDueRequired && !next ? 'Choose the next follow-up date.' :
    next && (!Number.isFinite(Date.parse(next)) || Date.parse(next) <= Date.now()) ? 'Choose a future follow-up date.' : '';
  const [edit, setEdit] = useState<{
    deal: Deal;
    stages: PipelineStage[];
  } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editLoading, setEditLoading] = useState<string | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let active = true;
    async function load() {
      const args = { p_filter: filter, p_offset: offset };
      const { data: value, error: err } = manager
        ? await supabase.rpc('sales_workspace', { ...args, p_days: days })
        : search.trim()
          ? await supabase.rpc('search_my_sales_queue', { ...args, p_search: search.trim() })
          : await supabase.rpc('my_sales_queue', args);
      if (manager && value && !err) {
        const overview = value as Overview;
        const dealIds = overview.queue.map(item => item.id);
        const [agents, hot, quotes, notes] = await Promise.all([
          supabase.from('profiles').select('id').eq('account_id', accountId).eq('account_role', 'agent'),
          supabase.from('deals').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open').eq('lead_temperature', 'hot'),
          owner ? supabase.rpc('quotation_summary', { p_days: days }) : Promise.resolve(null),
          dealIds.length ? supabase.from('deals').select('id,notes').eq('account_id', accountId).in('id', dealIds) : Promise.resolve(null),
        ]);
        if (!active) return;
        setHotCount(hot.error ? null : hot.count);
        const summary = quotes?.data as QuoteSummary | null | undefined;
        setQuoteSummary(quotes && !quotes.error && Array.isArray(summary?.staff) ? summary! : null);
        const ids = new Set(agents.data?.map((row) => row.id));
        const noteById = new Map<string, string | null>(notes?.data?.map(row => [row.id, typeof row.notes === 'string' ? row.notes : null]));
        setTeamUnavailable(!!agents.error);
        setData({
          ...overview,
          queue: overview.queue.map(item => ({ ...item, enquiry_notes: noteById.get(item.id) ?? null })),
          team: overview.team.filter((row) => ids.has(row.id)),
        });
      }
      if (!active) return;
      setError(!!err || !value);
      if (!manager && !err && value) {
        if (offset > 0 && !value.queue.length) { setOffset(0); return; }
        else {
          const personalQueue = value as PersonalQueue;
          // Migration 080 returns the enquiry text in the authorized queue.
          // Retain the previous RLS-scoped read on older deployments only.
          const ids = personalQueue.queue.filter((lead) => !Object.hasOwn(lead, 'enquiry_notes')).map((lead) => lead.id);
          if (ids.length) {
            const notes = await supabase.from('deals').select('id,notes').eq('account_id', accountId).in('id', ids);
            if (!active) return;
            if (!notes.error) {
              const byId = new Map<string, string | null>(notes.data?.map((row) => [row.id, typeof row.notes === 'string' ? row.notes : null]));
              personalQueue.queue = personalQueue.queue.map((lead) => Object.hasOwn(lead, 'enquiry_notes') ? lead : ({ ...lead, enquiry_notes: byId.get(lead.id) ?? null }));
            }
          }
          if (active) setPersonal(personalQueue);
        }
      }
      if (active) setBusy(false);
    }
    function run() {
      void load().catch(() => {
        if (active) {
          setError(true);
          setBusy(false);
        }
      });
    }
    // Debounce typed searches and invalidate any older in-flight response.
    const timer = !manager && search.trim() ? setTimeout(run, 250) : null;
    if (timer === null) run();
    return () => {
      active = false;
      if (timer !== null) clearTimeout(timer);
    };
  }, [supabase, accountId, manager, owner, days, filter, offset, version, search]);
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  function choose(nextFilter: Filter) {
    setFilter(nextFilter);
    setOffset(0);
    setBusy(true);
    if (filter === nextFilter && offset === 0) refresh();
  }
  function changeSearch(nextSearch: string) {
    if (nextSearch === search) return;
    // A new search starts across all assigned leads, including older ones.
    if (!search.trim() && nextSearch.trim()) setFilter('all');
    setSearch(nextSearch);
    setOffset(0);
    setBusy(true);
  }
  function page(nextOffset: number) {
    setOffset(nextOffset);
    setBusy(true);
  }
  async function editDeal(item: QueueItem) {
    setEditLoading(item.id);
    try {
      const { data: row, error: err } = await supabase
        .from('deals')
        .select('*,contact:contacts(*)')
        .eq('account_id', accountId)
        .eq('id', item.id)
        .single();
      if (err || !row) throw new Error('Deal unavailable');
      const deal = row as Deal;
      const stages = await supabase
        .from('pipeline_stages')
        .select('*')
        .eq('pipeline_id', deal.pipeline_id)
        .order('position');
      if (stages.error) throw new Error('Stages unavailable');
      setEdit({ deal, stages: stages.data as PipelineStage[] });
      setEditOpen(true);
    } catch {
      toast.error('Could not open deal. Refresh and try again.');
    } finally {
      setEditLoading(null);
    }
  }
  function startAction(item: QueueItem, kind: 'complete' | 'reschedule') {
    setAction({ item, kind });
    setNote('');
    setOutcome('');
    setLossReason('');
    setNext('');
  }
  async function submit() {
    if (!action || saving) return;
    if (validationMessage) { toast.error(validationMessage); return; }
    const noteOptional = !manager && NO_NOTE_OUTCOMES.has(outcome);
    const trimmedNote = note.trim();
    if (!trimmedNote && !noteOptional) return;
    if (!manager && outcome === 'Not interested' && !lossReason) {
      toast.error('Choose a reason before saving.');
      return;
    }
    const requiresNext = !manager && NEXT_DUE_REQUIRED.has(outcome);
    const nextDue = next ? new Date(next) : null;
    if (
      ((action.kind === 'reschedule' || requiresNext) && !nextDue) ||
      (nextDue &&
        (!Number.isFinite(nextDue.getTime()) ||
          nextDue.getTime() <= Date.now()))
    ) {
      toast.error('Choose a future follow-up date.');
      return;
    }
    const defaultNote =
      outcome === 'No answer'
        ? 'Attempted call — no answer'
        : outcome === 'Busy / Switch off'
          ? 'Line busy / switched off'
          : outcome === 'Call failed / disconnected'
            ? 'Call attempt failed or disconnected. Customer response not confirmed.'
            : '';
    const finalNote = trimmedNote || defaultNote;
    const formattedNote = manager
      ? finalNote
      : outcome === 'Not interested'
        ? `${outcome} · ${lossReason} · ${finalNote}`
        : `${outcome} · ${finalNote}`;
    setSaving(true);
    try {
      const { error: err } = await supabase.rpc('sales_follow_up_action', {
        p_deal: action.item.id,
        p_expected_due: action.item.follow_up_at,
        p_action: action.kind,
        p_note: formattedNote,
        p_next_due: nextDue?.toISOString() ?? null,
      });
      if (err) {
        toast.error(
          err.code === '40001'
            ? 'This follow-up changed. Refresh and try again.'
            : 'Could not record follow-up.'
        );
        if (err.code === '40001') {
          setAction(null);
          refresh();
        }
        return;
      }
      toast.success(
        action.kind === 'complete'
          ? 'Follow-up recorded'
          : 'Follow-up scheduled'
      );
      const item = action.item;
      setAction(null);
      setOffset(0);
      refresh();
      if (!manager && outcome === 'Quotation requested') router.push('/quotations?deal=' + encodeURIComponent(item.id));
      else if (!manager && ['Order confirmed', 'Not interested', 'Wrong number'].includes(outcome)) void editDeal(item);
    } catch {
      toast.error('Could not record follow-up.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className={
        manager ? 'border-border bg-card space-y-4 rounded-xl border p-4' : ''
      }
    >
      {!manager ? (
        <>
        <Catalogue accountId={accountId} />
        <MyLeads
          data={personal}
          error={error}
          busy={busy || !!editLoading}
          name={name}
          refresh={refresh}
          choose={choose}
          action={startAction}
          edit={editDeal}
          filter={filter === 'unassigned' ? 'all' : filter}
          offset={offset}
          page={page}
          pageSize={PAGE_SIZE}
          version={version}
          query={search}
          onSearch={changeSearch}
          heading={heading}
        />
        </>
      ) : (
        <>
          {owner && <Catalogue accountId={accountId} owner />}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">
                {manager ? 'Sales command centre' : 'My sales follow-ups'}
              </h2>
              <p className="text-muted-foreground text-xs">
                Open CRM opportunities and employee follow-up activity. Won/lost
                and activity: last {days} day{days === 1 ? '' : 's'}.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={refresh}
                disabled={busy}
              >
                Refresh
              </Button>
              <Link
                href="/pipelines"
                className="border-border hover:bg-muted rounded-lg border px-3 py-1.5 text-sm"
              >
                Pipeline
              </Link>
            </div>
          </div>
          {error ? (
            <p
              role="alert"
              className="border-destructive/40 rounded-lg border p-3 text-sm"
            >
              Sales workspace unavailable. Verify migration 063 and refresh.
            </p>
          ) : !data ? (
            <p className="text-muted-foreground text-sm">
              Loading sales workspace…
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                {[
                  ['Open', data.open, 'all'],
                  ['Due / overdue', data.due, 'due'],
                  ['Hot leads', hotCount ?? 'Unavailable', null],
                  ['No next step', data.unscheduled, 'unscheduled'],
                  ...(manager
                    ? [['Unassigned', data.unassigned, 'unassigned']]
                    : []),
                  ['Won deals', data.won, null],
                  ['Lost deals', data.lost, null],
                ].map(([label, count, key]) => (
                  <div
                    key={String(label)}
                    className="border-border bg-muted/30 rounded-lg border p-3"
                  >
                    <p className="text-muted-foreground text-xs">{label}</p>
                    <p
                      className={
                        'mt-1 text-xl font-semibold tabular-nums ' +
                        ((key === 'due' || key === 'unassigned' || label === 'Hot leads') && Number(count) > 0
                          ? 'text-rose-700 dark:text-rose-300'
                          : '')
                      }
                    >
                      {count}
                    </p>
                    {key && (
                      <button
                        type="button"
                        onClick={() => choose(key as Filter)}
                        className="text-primary dark:text-violet-300 mt-1 text-xs hover:underline"
                      >
                        View deals
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {manager && data.calls !== null && (
                <p className="text-muted-foreground text-sm">
                  <strong className="text-foreground">{data.calls}</strong>{' '}
                  AgentsOS call results received in this period.
                </p>
              )}

              <section className="rounded-lg border bg-card p-3">
                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">Sales Team Performance</h3>
                    {manager && (
                      <Link
                        className="text-sm underline underline-offset-4"
                        href="/settings?tab=members"
                      >
                        Manage team
                      </Link>
                    )}
                  </div>
                  <div className="border-border overflow-x-auto rounded-lg border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/50 text-muted-foreground">
                        <tr>
                          {[
                            'Sales agent',
                            'Open',
                            'Due',
                            'No date',
                            'Completed',
                            'Won',
                          ].map((h) => (
                            <th key={h} className="p-2 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {!data.team.length && (
                          <tr>
                            <td
                              colSpan={6}
                              className="text-muted-foreground p-3"
                            >
                              {teamUnavailable
                                ? 'Could not load sales agents. Refresh to retry.'
                                : 'No sales agents yet. Invite an agent in Manage team.'}
                            </td>
                          </tr>
                        )}
                        {data.team.map((m) => (
                          <tr className="border-border border-t" key={m.id}>
                            <td className="p-2 font-medium">{m.name}</td>
                            <td className="p-2">{m.open}</td>
                            <td
                              className={
                                'p-2 ' +
                                (m.due ? 'font-medium text-red-500' : '')
                              }
                            >
                              {m.due}
                            </td>
                            <td className="p-2">{m.unscheduled}</td>
                            <td className="p-2">{m.completed}</td>
                            <td className="p-2">{m.won}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    Completed counts follow-ups recorded by each agent. Won
                    counts deals currently assigned to them.
                  </p>
                </div>

              </section>
              {owner && <section className="rounded-lg border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Quotations and approvals</h3>
                  <Link href="/quotations" className="text-sm underline">View quotations</Link>
                </div>
                {quoteSummary ? <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                  <span>Issued value (last {days} days, before GST): <strong>{rupees(quoteSummary.staff.reduce((sum, row) => sum + Number(row.net), 0) * 100)}</strong></span>
                  <span>Awaiting approval: <strong className={quoteSummary.pending ? 'text-amber-700 dark:text-amber-300' : ''}>{quoteSummary.pending}</strong></span>
                  <span>Issuing / review: <strong>{quoteSummary.review}</strong></span>
                </div> : <p className="text-sm text-muted-foreground">Quotation summary unavailable. Open quotations to check status.</p>}
              </section>}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Follow-up queue</h3>
                  <select
                    aria-label="Filter sales queue"
                    value={filter}
                    onChange={(e) => choose(e.target.value as Filter)}
                    className="border-border bg-background rounded-md border px-2 py-1.5 text-sm"
                  >
                    <option value="all">All open opportunities</option>
                    <option value="due">Due / overdue</option>
                    <option value="unscheduled">No next step</option>
                    {manager && <option value="unassigned">Unassigned</option>}
                  </select>
                </div>
                {busy ? (
                  <p className="text-muted-foreground text-sm">
                    Loading queue…
                  </p>
                ) : data.queue.length === 0 ? (
                  <p className="border-border text-muted-foreground rounded-lg border border-dashed p-4 text-sm">
                    No opportunities match this filter.
                  </p>
                ) : (
                  <div className="border-border overflow-x-auto rounded-lg border">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted/50 text-muted-foreground text-xs">
                        <tr>
                          {[
                            'Opportunity / customer',
                            'Assigned to',
                            'Next follow-up',
                            'Actions',
                          ].map((h) => (
                            <th key={h} className="p-3 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.queue.map((item) => {
                          const due =
                            item.follow_up_at &&
                            Date.parse(item.follow_up_at) <= Date.now();
                          const callLink = signedInRunLink(item.agentsos_link);
                          const card = leadCard({ ...item, company: null });
                          return (
                            <tr
                              key={item.id}
                              className="border-border border-t align-top"
                            >
                              <td className="min-w-40 p-3">
                                <p className="font-medium">{card.heading}</p>
                                {card.preview && <p className="line-clamp-2 max-w-xl text-xs text-muted-foreground">{card.preview}</p>}
                                <p className="text-muted-foreground text-xs">
                                  {item.contact_name ||
                                    item.phone ||
                                    'Contact removed'}{' '}
                                  · {item.stage || 'Unknown stage'}
                                </p>
                                {item.phone_opted_out_at && (
                                  <p className="text-xs font-medium text-red-500">
                                    Phone opt-out — do not call
                                  </p>
                                )}
                                {callLink && (
                                  <div className="flex flex-wrap gap-2">
                                    <a href={`/api/agentos/media?deal=${encodeURIComponent(item.id)}&artifact=recording`} className="text-primary text-xs underline" target="_blank" rel="noopener noreferrer">Recording</a>
                                    <a href={`/api/agentos/media?deal=${encodeURIComponent(item.id)}&artifact=transcript`} className="text-primary text-xs underline" target="_blank" rel="noopener noreferrer">Transcript</a>
                                    {manager && <a href={callLink} className="text-primary text-xs underline" target="_blank" rel="noopener noreferrer">AgentOS</a>}
                                  </div>
                                )}
                              </td>
                              <td className="p-3">
                                {item.assignee ?? 'Unassigned'}
                              </td>
                              <td
                                className={
                                  'p-3 whitespace-nowrap ' +
                                  (due
                                    ? 'font-medium text-red-500'
                                    : 'text-muted-foreground')
                                }
                              >
                                {item.follow_up_at
                                  ? fmt(item.follow_up_at)
                                  : 'Not scheduled'}
                              </td>
                              <td className="p-3">
                                <div className="flex flex-wrap gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={editLoading !== null}
                                    onClick={() => editDeal(item)}
                                  >
                                    Edit
                                  </Button>
                                  {item.follow_up_at && (
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        startAction(item, 'complete')
                                      }
                                    >
                                      Complete
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      startAction(item, 'reschedule')
                                    }
                                  >
                                    {item.follow_up_at
                                      ? 'Reschedule'
                                      : 'Schedule'}
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="text-muted-foreground flex items-center justify-between text-xs">
                  <span>
                    {data.queue_total} opportunities · Page{' '}
                    {Math.floor(offset / PAGE_SIZE) + 1}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={offset === 0 || busy}
                      onClick={() => page(Math.max(0, offset - PAGE_SIZE))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={offset + PAGE_SIZE >= data.queue_total || busy}
                      onClick={() => page(offset + PAGE_SIZE)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </div>

              <details className="rounded-lg border bg-card p-3">
                <summary className="cursor-pointer font-semibold">Recent sales activity</summary>
                <div className="pt-2">
                  {data.activity.length ? (
                    <ul className="max-h-72 overflow-y-auto">
                      {data.activity.map((event) => (
                        <ActivityLine key={event.id} event={event} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      No recorded changes in this period.
                    </p>
                  )}
                </div>
              </details>
            </>
          )}
        </>
      )}
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open && !saving) setAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action?.kind === 'complete'
                ? (manager ? 'Complete follow-up' : 'Record outcome')
                : 'Schedule follow-up'}
            </DialogTitle>
            <DialogDescription>
              {[action?.item.company, action?.item.contact_name, action ? leadCard({ ...action.item, company: action.item.company ?? null }).heading : null]
                .filter(Boolean)
                .join(' · ')}
            </DialogDescription>
          </DialogHeader>
          {action && (action.item.last_issued_quote?.total_paise != null || action.item.last_note) && (
            <div className="bg-muted/50 space-y-1 rounded-md border px-3 py-2 text-xs">
              {typeof action.item.last_issued_quote?.total_paise === 'number' && (
                <p>
                  <span className="text-muted-foreground">Last quote (before GST): </span>
                  <strong>{rupees(action.item.last_issued_quote.total_paise)}</strong>
                  {action.item.last_issued_quote.valid_till && (
                    <span className="text-muted-foreground"> · Valid until {action.item.last_issued_quote.valid_till}</span>
                  )}
                </p>
              )}
              {action.item.last_note && (
                <p className="line-clamp-2 break-words">
                  <span className="text-muted-foreground">Last follow-up: </span>
                  {action.item.last_note}
                </p>
              )}
            </div>
          )}
          {!manager && (
            <label className="grid gap-1 text-sm">
              Conversation outcome <span className="text-muted-foreground">· required</span>
              <select
                value={outcome}
                onChange={(e) => {
                  const val = e.target.value;
                  setOutcome(val);
                  if (val !== 'Not interested') setLossReason('');
                }}
                className="rounded-md border bg-background p-2"
              >
                <option value="">Choose outcome</option>
                {OUTCOMES.map((value) => <option key={value}>{value}</option>)}
              </select>
              {outcome === 'Quotation requested' && <span className="text-xs text-muted-foreground">Save the follow-up, then open quotation creation.</span>}
              {['Order confirmed', 'Not interested', 'Wrong number'].includes(outcome) && <span className="text-xs text-muted-foreground">Save the outcome, then review the deal status.</span>}
            </label>
          )}
          {!manager && outcome === 'Not interested' && (
            <label className="grid gap-1 text-sm">
              Loss reason
              <select
                value={lossReason}
                onChange={(e) => setLossReason(e.target.value)}
                className="rounded-md border bg-background p-2"
              >
                <option value="">Choose reason</option>
                {LOSS_REASONS.map((reason) => <option key={reason}>{reason}</option>)}
              </select>
            </label>
          )}
          <label className="grid gap-1 text-sm">
            <span>
              Outcome notes / reason
              {!manager && NO_NOTE_OUTCOMES.has(outcome) && (
                <span className="text-muted-foreground"> · optional</span>
              )}
            </span>
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={manager ? 3000 : 2900}
              placeholder={
                !manager && NO_NOTE_OUTCOMES.has(outcome)
                  ? 'Optional (leave blank to save default note)'
                  : 'What happened? What is the next step?'
              }
            />
          </label>
          <div className="grid gap-1.5 text-sm">
            <label className="grid gap-1">
              <span>
                Next follow-up (local time)
                {action?.kind === 'complete' && (manager || !NEXT_DUE_REQUIRED.has(outcome)) ? ' · optional' : ' · required'}
              </span>
              <Input
                type="datetime-local"
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-1.5" aria-label="Quick callback times">
              {([
                ['+2 hrs', '2h'],
                ['Tomorrow 11 AM', 'tomorrow'],
                ['In 2 days', '2d'],
                ['Next Mon 11 AM', 'mon'],
              ] as const).map(([label, kind]) => (
                <Button
                  key={kind}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => setNext(quickCallbackValue(kind))}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          {validationMessage && <p role="status" className="text-xs text-muted-foreground">{validationMessage}</p>}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => setAction(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={saving || !!validationMessage}
              onClick={submit}
            >
              {saving ? 'Saving…' : 'Save outcome'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {edit && (
        <DealForm
          open={editOpen}
          onOpenChange={setEditOpen}
          deal={edit.deal}
          pipelineId={edit.deal.pipeline_id}
          stages={edit.stages}
          onSaved={() => {
            setOffset(0);
            refresh();
          }}
        />
      )}
    </section>
  );
}



