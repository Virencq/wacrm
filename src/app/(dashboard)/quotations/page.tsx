'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import {
  exceptions,
  proposal,
  rupees,
  type Product,
  type Quote,
} from '@/lib/quotations/pricing';

const api = '/api/quotations';
type History = {
  owner: boolean;
  quotes: Quote[];
  more: boolean;
  products?: Product[];
  customer?: string;
  title?: string;
  setup?: string;
};
const selectStyle = 'min-w-0 rounded-lg border bg-background p-2 text-sm';
export default function Quotations() {
  return (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  );
}
function Screen() {
  const id = useSearchParams().get('deal') || '';
  return <Workspace key={id} deal={id} />;
}
function PriceList() {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Product[]>([]);
  const [message, setMessage] = useState('');
  async function load() {
    setMessage('Loading prices…');
    setItems([]);
    try {
      const res = await fetch(api + '?prices=1', { cache: 'no-store' });
      const value = await res.json();
      if (!res.ok) throw Error(value.error);
      setItems(value.products);
      setMessage('');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Price list unavailable.');
    }
  }
  const shown = items.filter((p) =>
    (p.name + ' ' + p.code).toLowerCase().includes(search.trim().toLowerCase())
  );
  return (
    <details
      className="bg-card rounded-xl border p-4"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary className="cursor-pointer font-medium">
        General price list · before GST
      </summary>
      {message ? (
        <p className="pt-3 text-sm">{message}</p>
      ) : (
        <>
          <Input
            className="my-3"
            placeholder="Find product or item code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <ul className="max-h-80 divide-y overflow-auto text-sm">
            {shown.map((p) => (
              <li
                className="flex items-center justify-between gap-2 py-2"
                key={p.code}
              >
                <span>
                  {p.name} · {p.code}
                </span>
                <strong>
                  {rupees(p.paise)} / {p.uom}
                </strong>
              </li>
            ))}
          </ul>
          {!shown.length && <p>No matching products.</p>}
        </>
      )}
    </details>
  );
}
function Workspace({ deal }: { deal: string }) {
  const [data, setData] = useState<History | null>(null);
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);
  const [version, refresh] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState([{ code: '', qty: 1 }]);
  const [discount, setDiscount] = useState('0');
  const [reason, setReason] = useState('');
  const [exception, setException] = useState('');
  const [terms, setTerms] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reject, setReject] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({
      deal,
      page: String(page),
      pending: pending ? '1' : '0',
    });
    fetch(api + '?' + params, { cache: 'no-store', signal: ctrl.signal })
      .then(async (r) => {
        const value = await r.json();
        if (ctrl.signal.aborted) return;
        if (!r.ok) throw Error(value.error);
        setData(value);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted)
          setError(e.message || 'Cannot load quotations.');
      });
    return () => ctrl.abort();
  }, [deal, page, pending, version]);
  function reload(n = 0) {
    setData(null);
    setError('');
    setConfirm('');
    setReject('');
    setPage(n);
    refresh((v) => v + 1);
  }
  async function send(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const v = await r.json();
      if (!r.ok) {
        setError(v.error || 'Request failed. Refresh to check the status.');
        setConfirm('');
        return;
      }
      toast.success(
        v.state === 'issued'
          ? 'Quotation issued · ' + v.name
          : v.state === 'pending'
            ? 'Sent for owner approval'
            : 'Request declined'
      );
      setLines([{ code: '', qty: 1 }]);
      setDiscount('0');
      setReason('');
      setException('');
      setTerms('');
      reload();
    } catch {
      setError('Connection interrupted. Refresh history before trying again.');
    } finally {
      setBusy(false);
    }
  }
  const products = data?.products ?? [];
  const revision = (data?.quotes[0]?.revision ?? 0) + 1;
  const draft = { lines, discount, reason, exception, terms };
  const preview = (() => {
    try {
      return proposal(
        draft,
        products.map((p) => ({ ...p, floor: 0, maxBps: 400 }))
      );
    } catch {
      return null;
    }
  })();
  const locked = data?.quotes.some((q) =>
    ['pending', 'issuing', 'review'].includes(q.state)
  );
  return (
    <main className="mx-auto max-w-4xl space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link className="text-sm underline" href="/dashboard">
          Back to work queue
        </Link>
        {deal && (
          <Link href="/quotations" className="text-sm underline">
            All quotations
          </Link>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => reload()}
        >
          Refresh
        </Button>
      </div>
      <h1 className="text-2xl font-semibold">{data?.title || 'Quotations'}</h1>
      {!deal && <PriceList />}
      {error && (
        <p className="rounded-lg border p-3 text-sm" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading quotations…</p>}
      {data?.setup && <p className="text-muted-foreground">{data.setup}</p>}
      {data && deal && page === 0 && products.length > 0 && !locked && (
        <form
          className="bg-card space-y-4 rounded-xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!preview || busy) return;
            if (confirm !== 'create') {
              setConfirm('create');
              return;
            }
            void send({
              ...draft,
              action: 'create',
              customer: data.customer,
              id: crypto.randomUUID(),
              deal,
              revision,
              lines: preview.lines,
            });
          }}
          onChange={() => setConfirm('')}
        >
          <h2 className="font-semibold">
            {data.customer} · Revision {revision}
          </h2>
          <p className="text-muted-foreground text-sm">
            General price list · INR before GST · Valid for 15 days from issue
          </p>
          {lines.map((line, i) => (
            <div className="flex flex-wrap items-center gap-2" key={i}>
              <select
                aria-label={'Product ' + (i + 1)}
                required
                className={selectStyle + ' w-full flex-auto sm:w-64'}
                value={line.code}
                onChange={(e) =>
                  setLines(
                    lines.map((l, j) =>
                      i === j ? { ...l, code: e.target.value } : l
                    )
                  )
                }
              >
                <option value="">Choose product</option>
                {products.map((p) => (
                  <option
                    disabled={lines.some(
                      (other, j) => j !== i && other.code === p.code
                    )}
                    key={p.code}
                    value={p.code}
                  >
                    {p.name} · {p.code} · {rupees(p.paise)}/{p.uom}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                Qty
                <Input
                  className="w-20"
                  type="number"
                  min={1}
                  max={10000}
                  required
                  value={line.qty || ''}
                  onChange={(e) =>
                    setLines(
                      lines.map((l, j) =>
                        i === j ? { ...l, qty: Number(e.target.value) } : l
                      )
                    )
                  }
                />
              </label>
              {lines.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setLines(lines.filter((_, j) => j !== i));
                    setConfirm('');
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
          {lines.length < Math.min(products.length, 30) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setLines([...lines, { code: '', qty: 1 }]);
                setConfirm('');
              }}
            >
              Add product
            </Button>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Discount (%)
              <Input
                required
                type="number"
                min={0}
                step="0.01"
                max="99.99"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Terms
              <select
                className={selectStyle}
                value={exception}
                onChange={(e) => {
                  setException(e.target.value);
                  setTerms('');
                }}
              >
                <option value="">Standard</option>
                {exceptions.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
          {(Number(discount) > 2 || exception) && (
            <label className="grid gap-1 text-sm">
              Internal reason
              <Input
                required
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {exception && (
            <label className="grid gap-1 text-sm">
              Requested terms printed on the quotation
              <Textarea
                required
                maxLength={1000}
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
              />
            </label>
          )}
          {preview && (
            <div className="bg-muted rounded-lg p-3 text-sm">
              List {rupees(preview.gross)} · Discount{' '}
              {rupees(preview.gross - preview.total)}
              <p className="text-lg font-semibold">
                Before GST {rupees(preview.total)}
              </p>
            </div>
          )}
          <p className="text-muted-foreground text-sm">
            Above 2% requires a reason. Above 4%, product exceptions and special
            terms require owner approval.
          </p>
          <Button type="submit" disabled={!preview || busy || !!error}>
            {busy
              ? 'Saving…'
              : confirm === 'create'
                ? preview?.approval
                  ? 'Confirm approval request'
                  : 'Confirm issue or approval request'
                : 'Review quotation'}
          </Button>
          {confirm === 'create' && (
            <p className="text-sm">
              Confirm the customer, items and prices above. Eligible quotations
              will be submitted immediately to ERPNext.
            </p>
          )}
        </form>
      )}
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Quotation history</h2>
        {!deal && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPending(!pending);
              reload();
            }}
          >
            {pending ? 'Show all' : 'Needs attention'}
          </Button>
        )}
      </div>
      {data && !data.quotes.length && (
        <p className="text-muted-foreground">
          No matching requests. Select a customer and open Quotation from Today’s work.
        </p>
      )}
      {data?.quotes.map((q) => (
        <article
          key={q.id}
          className="bg-card space-y-3 rounded-xl border p-4 text-sm"
        >
          <div className="flex flex-wrap justify-between gap-2">
            <Link
              className="font-semibold underline"
              href={'/quotations?deal=' + q.deal_id}
            >
              {q.customer} · Rev {q.revision}
            </Link>
            <strong>
              {q.erp_name} · {q.state}
            </strong>
          </div>
          <p>
            {q.author_name} ·{' '}
            {new Date(q.created_at).toLocaleDateString('en-IN')} ·{' '}
            {q.offer.bps / 100}% off · {rupees(q.offer.total)} before GST
          </p>
          {q.offer.lines.map((l) => (
            <p key={l.code}>
              {l.name} ({l.code}) · {l.qty} × {rupees(l.net)}/{l.uom}
            </p>
          ))}
          {q.offer.reason && <p>Internal reason · {q.offer.reason}</p>}
          {q.offer.exception && (
            <p className="whitespace-pre-wrap">
              {q.offer.exception} · {q.offer.terms}
            </p>
          )}
          {q.decision_note && <p>Owner feedback · {q.decision_note}</p>}
          {q.state === 'issued' && (
            <div className="flex flex-wrap gap-4">
              <a className="underline" href={api + '?pdf=' + q.id}>
                Download ERPNext PDF
              </a>
              Valid until {q.valid_till}
            </div>
          )}
          {data.owner && q.state === 'pending' && (
            <div className="flex flex-wrap items-center gap-2">
              {confirm === q.id ? (
                <Button
                  disabled={busy || !!error}
                  onClick={() => void send({ action: 'approve', id: q.id })}
                >
                  Confirm approval and issue
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setConfirm(q.id)}>
                  Approve
                </Button>
              )}
              <Input
                className="w-56"
                placeholder="Reason for rejection"
                value={reject.startsWith(q.id) ? reject.slice(q.id.length) : ''}
                onChange={(e) => setReject(q.id + e.target.value)}
              />
              <Button
                variant="outline"
                disabled={
                  busy ||
                  !reject.startsWith(q.id) ||
                  !reject.slice(q.id.length).trim()
                }
                onClick={() =>
                  void send({
                    action: 'reject',
                    id: q.id,
                    note: reject.slice(q.id.length),
                  })
                }
              >
                Reject
              </Button>
            </div>
          )}
          {data.owner && ['issuing', 'review'].includes(q.state) && (
            <div>
              ERPNext reference {q.id}{' '}
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => void send({ action: 'reconcile', id: q.id })}
              >
                Check submission
              </Button>
              {q.state === 'review' && (
                <details className="mt-2">
                  <summary>Close failed request</summary>
                  <p>
                    Only after verifying there is no matching quotation in
                    ERPNext.
                  </p>
                  <Input
                    placeholder="Explain why issuance failed"
                    value={
                      reject.startsWith(q.id) ? reject.slice(q.id.length) : ''
                    }
                    onChange={(e) => setReject(q.id + e.target.value)}
                  />
                  <Button
                    disabled={
                      busy ||
                      !reject.startsWith(q.id) ||
                      !reject.slice(q.id.length).trim()
                    }
                    onClick={() =>
                      void send({
                        action: 'close_failed',
                        id: q.id,
                        note: reject.slice(q.id.length),
                      })
                    }
                  >
                    Verify absence and close
                  </Button>
                </details>
              )}
            </div>
          )}
        </article>
      ))}
      <div className="flex gap-3">
        {page > 0 && <Button onClick={() => reload(page - 1)}>Previous</Button>}
        {data?.more && <Button onClick={() => reload(page + 1)}>Next</Button>}
      </div>
    </main>
  );
}
