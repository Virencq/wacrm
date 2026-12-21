'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SalesActivity } from './owner-performance';
import { ChevronDown, RefreshCw, PhoneOff, Copy, Ellipsis } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { signedInRunLink } from '@/lib/sales/run-link';
import { buildAndroidDialIntent, isAndroidPhone } from '@/lib/sales/android-dialer';
import { createClient } from '@/lib/supabase/client';

const tabs = {
  all: 'All',
  due: 'Due / overdue',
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
  enquiry_notes?: string | null;
  lead_temperature: 'hot' | 'warm' | 'cold' | null;
  bucket: number;
};
export type PersonalQueue = {
  open: number;
  completed: number;
  queue_total: number;
  queue: Lead[];
} & Record<Exclude<LeadFilter, 'all'>, number>;

function CallButton({ phone }: { phone: string }) {
  function call() {
    if (isAndroidPhone(navigator.userAgent)) {
      const intent = buildAndroidDialIntent(phone);
      if (!intent) {
        toast.error('An Indian number with country code +91 is required for the Android dialer.');
        return;
      }
      toast.info('Opening WACRM dialer. Install or update the APK if it does not open.');
      // Keep this synchronous in the original click gesture; Chrome blocks
      // delayed external-app launches. No fallback to the SIM dialer on Android.
      window.location.href = intent;
      return;
    }
    // Preserve the existing desktop/iOS behavior.
    window.location.href = 'tel:' + phone.replace(/[^+0-9]/g, '');
  }
  return <Button size="sm" variant="outline" onClick={call}>Call</Button>;
}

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
  version,
  heading = "Today's work",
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
  version: number;
  heading?: string;
}) {
  const list = data?.queue ?? [];
  return (
    <div className="w-full space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{heading}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {name ? name + ' · ' : ''}
            {data
              ? `${data.completed} follow-ups completed today`
              : 'Sales follow-ups'}
          </p>
        </div>
        <div className="flex items-center gap-3">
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
          Your leads could not load. Refresh or contact your administrator.
        </p>
      ) : !data ? (
        <p role="status">Loading your leads…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y py-3" aria-label="Work summary">
            {([
              ['Open leads', data.open, 'all'],
              ['Due / overdue', data.due, 'due'],
              ['Later today', data.today, 'today'],
              ['Completed today', data.completed, null],
            ] as const).map(([label, count, key]) => (
              <div key={label} className="flex items-baseline gap-2">
                <p className="text-sm text-muted-foreground">{label}</p>
                {key ? (
                  <button type="button" className={`text-lg font-semibold tabular-nums hover:underline ${key === 'due' && count ? 'text-destructive' : ''}`} onClick={() => choose(key)} aria-label={`${label}: ${count}`}>{count}</button>
                ) : <p className="text-lg font-semibold tabular-nums">{count}</p>}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">My leads</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Follow-up filter" value={filter in colors ? '' : filter}
                onChange={(e) => choose(e.target.value as LeadFilter)}
                className="rounded-md border bg-background px-3 py-2 text-sm">
                {filter in colors && <option value="" disabled>Follow-up date</option>}
                {(['all', 'due', 'today', 'unscheduled'] as const).map(k =>
                  <option key={k} value={k}>{tabs[k]} ({k === 'all' ? data.open : data[k]})</option>
                )}
              </select>
              <select aria-label="Lead rating filter" value={filter in colors ? filter : ''}
                onChange={(e) => choose((e.target.value || 'all') as LeadFilter)}
                className="rounded-md border bg-background px-3 py-2 text-sm">
                <option value="">Filter by rating</option>
                {(['hot', 'warm', 'cold', 'unrated'] as const).map(k =>
                  <option key={k} value={k}>{tabs[k]} ({data[k]})</option>
                )}
              </select>
            </div>
          </div>
          <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
            <span>Due first · Hot leads first within each group · IST</span>
            <details>
              <summary className="cursor-pointer">Lead rating guide</summary>
              <p className="mt-2 max-w-xs leading-5">Hot — ready for a quote or decision. Warm — interested, still comparing. Cold — no current plan. Leave new enquiries unrated until you know.</p>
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
              {list.map((item, index) => {
                const call = signedInRunLink(item.agentsos_link);
                const istDay = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
                const dueMs = item.follow_up_at ? Date.parse(item.follow_up_at) : NaN;
                const overdue = item.bucket === 0 && Number.isFinite(dueMs) && istDay(dueMs) < istDay(Date.now());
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
                  <li key={item.id} className="grid gap-3 p-4 sm:p-5 lg:grid-cols-[minmax(10rem,1fr)_minmax(12rem,1.4fr)_minmax(8rem,0.7fr)_minmax(11rem,auto)] lg:items-start">
                    <div className="min-w-0 space-y-1">
                      {index === 0 && offset === 0 && filter === 'all' && item.bucket !== 3 && <p className="text-primary text-xs font-medium">Next recommended lead</p>}
                      {(() => {
                        const name = item.contact_name || item.company || item.phone || item.title;
                        const digits = (value: string) => value.replace(/[^0-9]/g, '');
                        const nameIsPhone = !!item.phone && digits(name).length >= 7 && digits(name) === digits(item.phone);
                        return <>
                          <button type="button" className="block text-left font-semibold break-words hover:underline" onClick={() => edit(item)}>{name}</button>
                          {item.contact_name && item.company && item.company !== name && <p className="text-muted-foreground text-sm">{item.company}</p>}
                          {item.phone_opted_out_at ? (
                            <p className="flex items-center gap-1 text-sm text-destructive"><PhoneOff className="size-4" /> Do not call · opted out</p>
                          ) : item.phone && !nameIsPhone ? (
                            <button type="button" className="inline-flex items-center gap-2 text-sm tabular-nums text-muted-foreground hover:underline"
                              aria-label={`Copy ${item.phone}`}
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(item.phone!);
                                  toast.success('Phone number copied');
                                } catch {
                                  toast.error('Select and copy the number manually.');
                                }
                              }}>
                              {item.phone} <Copy className="size-3.5" />
                            </button>
                          ) : null}
                        </>;
                      })()}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs text-muted-foreground lg:hidden">Requirement</p>
                      <p className="text-sm font-medium break-words">{item.title === (item.contact_name || item.company || item.phone) ? 'Enquiry' : item.title}</p>
                      {item.stage && <p className="text-xs text-muted-foreground">{item.stage}</p>}
                      {item.enquiry_notes && <details className="group text-sm">
                        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Enquiry notes</summary>
                        <p className="mt-1 whitespace-pre-wrap break-words">{item.enquiry_notes}</p>
                      </details>}
                      {item.last_note && <p className="text-muted-foreground line-clamp-2 text-sm break-words">Last note · {item.last_note}</p>}
                      {call && <a className="text-primary block text-xs underline" href={call} target="_blank" rel="noopener noreferrer">Last AgentsOS call</a>}
                    </div>
                    <div className="space-y-2">
                      <p
                        className={`text-sm font-medium ${item.bucket === 0 ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}`}
                      >
                        {item.bucket === 0
                          ? (overdue ? 'Overdue · ' : 'Due now · ')
                          : item.bucket === 1
                            ? 'Today · '
                            : ''}
                        {time ?? 'No follow-up scheduled'}
                      </p>
                      
                      <Temperature lead={item} refresh={refresh} />
                    </div>
                    <div className="space-y-2">
                      <Button size="sm" onClick={() => action(item, time ? 'complete' : 'reschedule')}>
                        {time ? 'Record outcome' : 'Schedule follow-up'}
                      </Button>
                      <div className="flex flex-wrap items-center gap-2">
                        {item.phone && !item.phone_opted_out_at && <CallButton phone={item.phone} />}
                        <ChatButton id={item.id} />
                        <details className="relative">
                          <summary aria-label="More lead actions" className="list-none cursor-pointer rounded-md border p-2 hover:bg-muted"><Ellipsis className="size-4" /></summary>
                          <div className="absolute right-0 z-20 mt-1 flex min-w-40 flex-col items-stretch gap-1 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg">
                            {time && <Button size="sm" variant="ghost" className="justify-start" onClick={() => action(item, 'reschedule')}>Reschedule</Button>}
                            <Button size="sm" variant="ghost" className="justify-start" onClick={() => edit(item)}>Deal details</Button>
                            <Link className="rounded-md px-3 py-2 text-sm hover:bg-muted" href={'/quotations?deal=' + item.id}>Quotation</Link>
                          </div>
                        </details>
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
      <details className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer text-sm font-medium">More sales activity</summary>
        <div className="pt-3"><SalesActivity personal refreshVersion={version} /></div>
      </details>
    </div>
  );
}
