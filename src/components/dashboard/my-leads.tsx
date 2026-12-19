'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SalesActivity } from './owner-performance';
import { ChevronDown, RefreshCw, PhoneOff, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { signedInRunLink } from '@/lib/sales/run-link';
import { createClient } from '@/lib/supabase/client';

const tabs = {
  all: 'All',
  due: 'Due now',
  today: 'Later today',
  unscheduled: 'No date',
  hot: 'Hot',
  warm: 'Warm',
  cold: 'Cold',
  unrated: 'Not rated',
};
const colors = {
  hot: 'bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
  warm: 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  cold: 'bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  unrated: 'bg-muted text-muted-foreground',
};
export type LeadFilter = keyof typeof tabs;
export type Lead = {
  id: string;
  title: string;
  contact_name: string | null;
  company: string | null;
  phone: string | null;
  phone_opted_out_at: string | null;
  stage: string | null;
  follow_up_at: string | null;
  agentsos_link: string | null;
  updated_at: string;
  last_note: string | null;
  lead_temperature: 'hot' | 'warm' | 'cold' | null;
  bucket: number;
};
export type PersonalQueue = {
  open: number;
  completed: number;
  queue_total: number;
  queue: Lead[];
} & Record<Exclude<LeadFilter, 'all'>, number>;

function ChatButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      const { data, error } = await createClient().rpc('open_sales_chat', { p_deal: id });
      if (error || !data) throw new Error();
      router.push('/inbox?c=' + encodeURIComponent(data as string));
    } catch {
      toast.error('Chat unavailable. Check the assignment with the owner.');
    } finally {
      setBusy(false);
    }
  }
  return <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()}>WhatsApp</Button>;
}

function Temperature({ lead, refresh }: { lead: Lead; refresh: () => void }) {
  const [saving, setSaving] = useState(false);
  async function change(value: string) {
    setSaving(true);
    try {
      const { error } = await createClient()
        .from('deals')
        .update({ lead_temperature: value === 'unrated' ? null : value })
        .eq('id', lead.id)
        .eq('status', 'open')
        .eq('updated_at', lead.updated_at)
        .select('id')
        .single();
      if (error) throw error;
      toast.success('Lead rating updated');
    } catch {
      toast.error('Could not update rating. Check the latest lead details.');
    } finally {
      setSaving(false);
      refresh();
    }
  }
  return (
    <label
      className={`relative inline-flex shrink-0 items-center rounded-full text-xs font-semibold ${colors[lead.lead_temperature ?? 'unrated']}`}
    >
      <select
        disabled={saving}
        aria-label={`Lead rating for ${lead.contact_name || lead.title}`}
        value={lead.lead_temperature ?? 'unrated'}
        onChange={(e) => void change(e.target.value)}
        className="cursor-pointer appearance-none rounded-full bg-transparent py-2 pr-7 pl-3 focus-visible:ring-2"
      >
        {(['unrated', 'hot', 'warm', 'cold'] as const).map((k) => (
          <option className="bg-background text-foreground" key={k} value={k}>
            {tabs[k]}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2 size-3"
      />
    </label>
  );
}

export function MyLeads({
  data,
  error,
  busy,
  filter,
  choose,
  refresh,
  edit,
  action,
  offset,
  page,
  name,
  pageSize,
}: {
  data: PersonalQueue | null;
  error: boolean;
  busy: boolean;
  filter: LeadFilter;
  choose: (k: LeadFilter) => void;
  refresh: () => void;
  edit: (lead: Lead) => void;
  action: (lead: Lead, kind: 'complete' | 'reschedule') => void;
  offset: number;
  page: (n: number) => void;
  name?: string | null;
  pageSize: number;
}) {
  const list = data?.queue ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <SalesActivity personal />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">My leads</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {name ? name + ' · ' : ''}
            {data
              ? `${data.completed} follow-ups completed today`
              : 'Sales follow-ups'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/quotations" className="text-sm underline">
            Quotes
          </Link>

          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={busy}
            aria-label="Refresh leads"
          >
            <RefreshCw className="size-4" />
          </Button>
        </div>
      </header>
      {error ? (
        <p role="alert">
          Leads could not load. Refresh or ask your administrator to check
          migration 066.
        </p>
      ) : !data ? (
        <p role="status">Loading your leads…</p>
      ) : (
        <>
          <div role="group" aria-label="Filter my leads" className="space-y-2">
            {(
              [
                ['all', 'due', 'today', 'unscheduled'],
                ['hot', 'warm', 'cold', 'unrated'],
              ] as const
            ).map((group) => (
              <div key={group[0]} className="flex flex-wrap gap-1.5">
                {group.map((k) => (
                  <button
                    type="button"
                    aria-pressed={filter === k}
                    key={k}
                    onClick={() => choose(k)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition sm:px-3 sm:text-sm ${filter === k ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-muted'}`}
                  >
                    {k in colors && (
                      <span
                        aria-hidden
                        className={`size-2 rounded-full ${k === 'hot' ? 'bg-rose-500' : k === 'warm' ? 'bg-amber-500' : k === 'cold' ? 'bg-sky-500' : 'bg-zinc-400'}`}
                      />
                    )}
                    {tabs[k]}{' '}
                    <span className="tabular-nums opacity-80">
                      {k === 'all' ? data.open : data[k]}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
            <span>Due first · Prioritise hot leads · Times in IST</span>
            <details>
              <summary className="cursor-pointer">How to rate leads</summary>
              <p className="mt-2 max-w-xs leading-5">
                Hot — ready for a quote or decision. Warm — interested, still
                comparing. Cold — no current plan. Leave new enquiries unrated
                until you know.
              </p>
            </details>
          </div>
          {busy ? (
            <p role="status">Updating leads…</p>
          ) : list.length === 0 ? (
            <div className="bg-muted/40 rounded-xl p-6 text-center">
              <p>
                {!data.open
                  ? 'No open leads assigned to you.'
                  : filter === 'due'
                    ? 'You’re caught up. No follow-ups due now.'
                    : 'No leads in this view.'}
              </p>
              {(filter !== 'all' || offset > 0) && (
                <Button variant="link" onClick={() => choose('all')}>
                  Show all leads
                </Button>
              )}
            </div>
          ) : (
            <ol className="divide-border border-border bg-card divide-y rounded-xl border">
              {list.map((item) => {
                const call = signedInRunLink(item.agentsos_link);
                const time = item.follow_up_at
                  ? new Date(item.follow_up_at).toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      day: 'numeric',
                      month: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : null;
                return (
                  <li
                    key={item.id}
                    className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="text-left font-semibold break-words hover:underline"
                          onClick={() => edit(item)}
                        >
                          {item.contact_name || item.company || item.title}
                        </button>
                        <Temperature lead={item} refresh={refresh} />
                      </div>
                      <p className="text-muted-foreground text-sm break-words">
                        {[
                          item.contact_name ? item.company : null,
                          item.title,
                          item.stage,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {item.phone_opted_out_at ? (
                        <p className="flex items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-sm font-medium text-rose-800">
                          <PhoneOff className="size-4" />
                          Do not call · opted out
                        </p>
                      ) : (
                        item.phone && (
                          <button
                            type="button"
                            className="inline-flex items-center gap-2 text-sm tabular-nums hover:underline"
                            aria-label={`Copy ${item.phone}`}
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  item.phone!
                                );
                                toast.success('Phone number copied');
                              } catch {
                                toast.error(
                                  'Select and copy the number manually.'
                                );
                              }
                            }}
                          >
                            {item.phone}
                            <Copy className="size-3.5" />
                          </button>
                        )
                      )}
                      {item.last_note && (
                        <p className="text-muted-foreground line-clamp-2 text-sm break-words">
                          Last note · {item.last_note}
                        </p>
                      )}
                      {call && (
                        <a
                          className="text-primary block text-xs underline"
                          href={call}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Last AgentsOS call
                        </a>
                      )}
                    </div>
                    <div className="space-y-2 md:text-right">
                      <p
                        className={`text-sm font-medium ${item.bucket === 0 ? 'rounded-md bg-rose-50 px-2 py-1 text-rose-800 dark:bg-rose-950 dark:text-rose-200' : 'text-muted-foreground'}`}
                      >
                        {item.bucket === 0
                          ? 'Due now · '
                          : item.bucket === 1
                            ? 'Today · '
                            : ''}
                        {time ?? 'No follow-up scheduled'}
                      </p>
                      <div className="flex flex-wrap gap-2 md:justify-end">
                        <ChatButton id={item.id} />
                        {item.phone && !item.phone_opted_out_at && <Button size="sm" variant="outline" render={<a href={'tel:' + item.phone.replace(/[^+0-9]/g, '')} />}>Call</Button>}
                        {time && (
                          <Button
                            size="sm"
                            onClick={() => action(item, 'complete')}
                          >
                            Record outcome
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant={time ? 'outline' : 'default'}
                          onClick={() => action(item, 'reschedule')}
                        >
                          {time ? 'Reschedule' : 'Schedule follow-up'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => edit(item)}
                        >
                          Deal
                        </Button>
                        <Link
                          className="self-center text-sm underline"
                          href={'/quotations?deal=' + item.id}
                        >
                          Quote
                        </Link>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {(data.queue_total > pageSize || offset > 0) && (
            <div className="flex items-center justify-between text-sm">
              <Button
                variant="outline"
                disabled={!offset || busy}
                onClick={() => page(offset - pageSize)}
              >
                Previous
              </Button>
              {offset + 1}–{Math.min(offset + pageSize, data.queue_total)} of{' '}
              {data.queue_total}
              <Button
                variant="outline"
                disabled={offset + pageSize >= data.queue_total || busy}
                onClick={() => page(offset + pageSize)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
