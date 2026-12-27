import { isUuid } from '@/lib/api/v1/pagination';
import { captureSalesEvent } from '../customers/customer-capture';

const STATUSES = ['completed', 'no_answer', 'busy', 'failed', 'cancelled'];
const STAGES = ['new', 'qualified', 'opt_out', 'note'];

import { signedInRunLink } from './run-link';

const date = (v: unknown): v is string =>
  typeof v === 'string' && Number.isFinite(Date.parse(v));

/** Keep the established 062 contract; optional fields only extend it. */
export function validateSalesEvent(input: unknown, accountId: string) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const b = input as Record<string, unknown>;
  const status = b.status ?? 'completed';
  if (
    b.account_id !== accountId ||
    typeof b.phone !== 'string' ||
    !/^\+[1-9]\d{6,14}$/.test(b.phone) ||
    typeof b.event_id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.event_id) ||
    typeof b.stage !== 'string' ||
    !STAGES.includes(b.stage) ||
    typeof b.summary !== 'string' ||
    !b.summary.trim() ||
    b.summary.length > 3000 ||
    !date(b.started_at) ||
    (b.lead_temperature != null &&
      (typeof b.lead_temperature !== 'string' ||
        !['hot', 'warm', 'cold'].includes(b.lead_temperature))) ||
    ((b.deal_title != null || b.lead_temperature != null) &&
      !['new', 'qualified'].includes(b.stage)) ||
    (b.follow_up != null && !date(b.follow_up)) ||
    typeof status !== 'string' ||
    !STATUSES.includes(status) ||
    (status !== 'completed' && !['note', 'opt_out'].includes(b.stage)) ||
    (b.ended_at != null &&
      (!date(b.ended_at) ||
        Date.parse(b.ended_at) < Date.parse(b.started_at))) ||
    (b.duration_seconds != null &&
      (typeof b.duration_seconds !== 'number' ||
        !Number.isInteger(b.duration_seconds) ||
        b.duration_seconds < 0 ||
        b.duration_seconds > 86400)) ||
    ['product', 'name', 'email', 'company', 'deal_title'].some(
      (k) => b[k] != null && (typeof b[k] !== 'string' || b[k].length > 200)
    ) ||
    (b.deal_id != null && (typeof b.deal_id !== 'string' || !isUuid(b.deal_id))) ||
    (b.dialed_by != null && (typeof b.dialed_by !== 'string' || !isUuid(b.dialed_by) || typeof b.deal_id !== 'string'))
  )
    return null;
  const link = signedInRunLink(b.link);
  if (!link && (status === 'completed' || b.link != null)) return null;
  const hasReconciliation =
    b.follow_up_deal_id != null || b.expected_follow_up_at != null;
  if (
    hasReconciliation &&
    (b.stage !== 'note' ||
      status !== 'completed' ||
      typeof b.follow_up_deal_id !== 'string' ||
      !isUuid(b.follow_up_deal_id) ||
      !date(b.expected_follow_up_at) ||
      !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}(:?\d{2})?)$/.test(
        b.expected_follow_up_at
      ))
  )
    return null;
  let customerCapture;
  try { customerCapture = captureSalesEvent(b); } catch { return null; }
  return {
    customer_capture: customerCapture,
    account_id: accountId,
    phone: b.phone,
    event_id: b.event_id,
    stage: b.stage,
    summary: b.summary.trim(),
    started_at: new Date(b.started_at).toISOString(),
    follow_up: date(b.follow_up) ? new Date(b.follow_up).toISOString() : null,
    link,
    status,
    ended_at: date(b.ended_at) ? new Date(b.ended_at).toISOString() : null,
    duration_seconds: b.duration_seconds ?? 0,
    product: b.product,
    deal_title: typeof b.deal_title === 'string' ? b.deal_title.trim() || null : null,
    lead_temperature: b.lead_temperature ?? null,
    name: b.name,
    email: b.email,
    company: b.company,
    deal_id: typeof b.deal_id === 'string' ? b.deal_id : null,
    dialed_by: typeof b.dialed_by === 'string' ? b.dialed_by : null,
    follow_up_deal_id: b.follow_up_deal_id ?? null,
    // Preserve Postgres sub-millisecond precision for the optimistic equality check.
    expected_follow_up_at: b.expected_follow_up_at ?? null,
  };
}


