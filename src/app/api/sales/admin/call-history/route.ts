import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const params = new URL(request.url).searchParams;
    const offset = Number(params.get('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
      return NextResponse.json({ error: 'Invalid offset' }, { status: 400 });
    // The sales day is India time, independent of the server timezone.
    const now = new Date();
    const day = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
    const start = new Date(day + 'T00:00:00+05:30').toISOString();
    const end = new Date(Date.parse(start) + 86400000).toISOString();
    const db = supabaseAdmin();
    const { data, error } = await db.from('call_logs')
      .select('id,provider,status,outcome,summary,transcript,duration_seconds,started_at,created_at,agentsos_link,metadata,contacts(name,phone,company)')
      .eq('account_id', ctx.accountId)
      .or(`and(started_at.gte.${start},started_at.lt.${end}),and(started_at.is.null,created_at.gte.${start},created_at.lt.${end})`)
      .order('started_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + 50);
    if (error) return NextResponse.json({ error: 'Call history unavailable' }, { status: 503 });
    const rows = data ?? [];
    const ids = [...new Set(rows.flatMap(r => [r.metadata?.assigned_to, r.metadata?.dialed_by]).filter((v): v is string =>
      typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)))];
    const profiles = ids.length ? await db.from('profiles').select('id,full_name')
      .eq('account_id', ctx.accountId).in('id', ids) : { data: [] };
    const names = new Map((profiles.data ?? []).map(p => [p.id, p.full_name]));
    return NextResponse.json({
      day, nextOffset: rows.length > 50 ? offset + 50 : null,
      calls: rows.slice(0, 50).map(r => ({
        id: r.id, provider: r.provider, status: r.status, outcome: r.outcome,
        summary: r.summary, transcript: r.transcript, duration: r.duration_seconds,
        time: r.started_at ?? r.created_at, link: r.agentsos_link,
        contact: r.contacts, assignedName: names.get(r.metadata?.assigned_to) ?? null,
        dialedByName: names.get(r.metadata?.dialed_by) ?? null,
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
