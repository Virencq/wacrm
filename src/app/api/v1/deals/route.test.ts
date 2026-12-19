import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireApiKey, from, eq, lte, is, neq, or } = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  from: vi.fn(),
  eq: vi.fn(),
  lte: vi.fn(),
  is: vi.fn(),
  neq: vi.fn(),
  or: vi.fn(),
}));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey }));
import { GET } from './route';

describe('CRM sales queue API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const query = {
      select: vi.fn(),
      eq,
      lte,
      is,
      neq,
      or,
      order: vi.fn(),
      limit: vi.fn(),
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ data: [], error: null }),
    };
    for (const name of [
      'select',
      'eq',
      'lte',
      'is',
      'neq',
      'or',
      'order',
      'limit',
    ] as const)
      query[name].mockReturnValue(query);
    from.mockReturnValue(query);
    requireApiKey.mockResolvedValue({
      accountId: 'tenant-one',
      scopes: ['deals:read', 'contacts:read'],
      supabase: { from },
    });
  });
  it('limits due opportunities to the caller account and non-opted-out phone contacts', async () => {
    const res = await GET(
      new Request('https://crm.test/api/v1/deals?due=true&account_id=foreign')
    );
    expect(res.status).toBe(200);
    expect(eq).toHaveBeenCalledWith('account_id', 'tenant-one');
    expect(eq).toHaveBeenCalledWith('contact.account_id', 'tenant-one');
    expect(eq).toHaveBeenCalledWith('status', 'open');
    expect(lte).toHaveBeenCalledWith('follow_up_at', expect.any(String));
    expect(is).toHaveBeenCalledWith('contact.phone_opted_out_at', null);
    expect(neq).toHaveBeenCalledWith('contact.phone', '');
    expect(await res.json()).toEqual({ data: [], meta: { next_cursor: null } });
  });
  it('rejects malformed ids before touching the database', async () => {
    expect(
      (await GET(new Request('https://crm.test/api/v1/deals?contact_id=bad')))
        .status
    ).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it('requires contact read permission as well as deal read', async () => {
    requireApiKey.mockResolvedValue({
      accountId: 'tenant-one',
      scopes: ['deals:read'],
      supabase: { from },
    });
    expect(
      (await GET(new Request('https://crm.test/api/v1/deals'))).status
    ).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });
});
