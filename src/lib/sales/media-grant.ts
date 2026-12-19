import { createHmac } from 'node:crypto';
import { signedInRunLink } from './run-link';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const eventId = /^[a-f0-9]{64}$/;
const secretPattern = /^[a-f0-9]{64}$/;

type Profile = { id: string; account_id: string; account_role: string };
type Deal = { id: string; account_id: string; contact_id: string; assigned_to: string | null };

export function canReadDealMedia(profile: Profile, deal: Deal): boolean {
  return profile.account_id === deal.account_id &&
    (['owner', 'admin'].includes(profile.account_role) ||
      (profile.account_role === 'agent' && deal.assigned_to === profile.id));
}

export function mediaOrigin(value: string | undefined): string | null {
  try {
    if (!value) return null;
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash ||
        url.pathname !== '/' ||
        !(url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))))
      return null;
    return url.origin;
  } catch { return null; }
}

type CallRow = {
  account_id: string;
  contact_id: string;
  provider: string;
  provider_call_id: string | null;
  status: string;
  agentsos_link: string | null;
  metadata: unknown;
};

export function issueMediaTicket(
  profile: Profile, deal: Deal, call: CallRow, artifact: string,
  secret: string, timestamp = Math.floor(Date.now() / 1000)
): string | null {
  if (!canReadDealMedia(profile, deal) ||
      !uuid.test(deal.account_id) || !uuid.test(deal.id) ||
      call.account_id !== deal.account_id || call.contact_id !== deal.contact_id ||
      call.provider !== 'agentsos' || call.status !== 'completed' ||
      !call.provider_call_id || !eventId.test(call.provider_call_id) ||
      !['recording', 'transcript'].includes(artifact) || !secretPattern.test(secret) ||
      !Number.isInteger(timestamp) || !/^\d{10}$/.test(String(timestamp)) ||
      !call.metadata || typeof call.metadata !== 'object') return null;
  const m = call.metadata as Record<string, unknown>;
  if (m.deal_id !== deal.id || m.event_id !== call.provider_call_id) return null;
  const link = signedInRunLink(call.agentsos_link ?? m.link);
  if (!link) return null;
  const match = /^\/workflow\/([1-9]\d{0,9})\/run\/([1-9]\d{0,9})$/.exec(new URL(link).pathname);
  if (!match || [match[1], match[2]].some(n => Number(n) > 2147483647)) return null;
  const body = ['v1', deal.account_id, deal.id, match[1], match[2],
    call.provider_call_id, artifact, timestamp].join('.');
  return body + '.' + createHmac('sha256', secret).update(body).digest('hex');
}
