"use client";

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { signedInRunLink } from '@/lib/sales/run-link';

type Call = {
  id: string; provider: string; status: string; outcome: string | null;
  summary: string | null; transcript: string | null; duration: number;
  time: string; link: string | null; assignedName: string | null; dialedByName: string | null;
  contact: { name: string | null; phone: string; company: string | null } | null;
};
type Page = { day: string; nextOffset: number | null; calls: Call[] };

const clock = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true,
});

export function AdminCallHistory() {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (offset = 0) => {
    setLoading(true);
    try {
      const response = await fetch('/api/sales/admin/call-history?offset=' + offset, { cache: 'no-store' });
      if (!response.ok) throw new Error('Call history unavailable');
      const next: Page = await response.json();
      setPage(previous => offset && previous?.day === next.day
        ? { ...next, calls: [...previous.calls, ...next.calls.filter(c => !previous.calls.some(p => p.id === c.id))] }
        : next);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [load]);
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Today's call history</h2>
          <p className="text-xs text-muted-foreground">All synced calls · India time{page ? ' · ' + page.day : ''}</p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>Refresh</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">Call history could not be loaded. Please refresh.</p>}
      {!page && !error && <p role="status">Loading calls…</p>}
      {page?.calls.length === 0 && <p className="text-sm text-muted-foreground">No calls synced today yet.</p>}
      {page?.calls.map(call => {
        const link = signedInRunLink(call.link);
        return (
          <article key={call.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{call.contact?.name || call.contact?.phone || 'Unknown caller'}</strong>
              <time dateTime={call.time} className="text-sm text-muted-foreground">{clock.format(new Date(call.time))}</time>
            </div>
            <p className="text-sm text-muted-foreground">
              {[call.contact?.phone, call.contact?.company, call.status.replaceAll('_', ' '),
                call.duration + 's', call.dialedByName ? 'Dialed by ' + call.dialedByName : call.assignedName ? 'Assigned to ' + call.assignedName : null].filter(Boolean).join(' · ')}
            </p>
            {call.summary && <p className="whitespace-pre-wrap break-words text-sm">{call.summary}</p>}
            {call.transcript
              ? <details><summary className="cursor-pointer text-sm font-medium">Transcript</summary>
                  <p className="whitespace-pre-wrap break-words text-sm">{call.transcript}</p></details>
              : <p className="text-xs text-muted-foreground">Transcript {link ? 'available through call record when processed' : 'not synced'}</p>}
            {link && <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">Open recording and transcript</a>}
          </article>
        );
      })}
      {page?.nextOffset != null && <Button variant="outline" size="sm" disabled={loading}
        onClick={() => void load(page.nextOffset!)}>Load more</Button>}
    </section>
  );
}
