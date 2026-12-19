import { describe, expect, it, vi, beforeEach } from 'vitest';

const { requireApiKey, rpc } = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey }));
import { GET } from './route';
const request = (phone: string) =>
  new Request(
    'https://crm.test/api/v1/calls/context?phone=' + encodeURIComponent(phone)
  );

describe('AgentsOS context API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireApiKey.mockResolvedValue({
      accountId: 'tenant-one',
      scopes: ['deals:read', 'calls:read', 'contacts:read'],
      supabase: { rpc },
    });
    rpc.mockResolvedValue({
      data: { contact: null, phone_opted_out: false, open_deals: [] },
      error: null,
    });
  });
  it('requires the combined read scopes', async () => {
    requireApiKey.mockResolvedValue({
      accountId: 'tenant-one',
      scopes: ['deals:read'],
      supabase: { rpc },
    });
    expect((await GET(request('+919123456789'))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('binds context to the API key account', async () => {
    const res = await GET(
      new Request(request('+919123456789').url + '&account_id=foreign')
    );
    expect(res.status).toBe(200);
    expect(requireApiKey).toHaveBeenCalledWith(
      expect.any(Request),
      'deals:read'
    );
    expect(rpc).toHaveBeenCalledWith('agentsos_contact_context', {
      a: 'tenant-one',
      tel: '+919123456789',
    });
  });
  it('rejects a non-international phone', async () => {
    expect((await GET(request('9123456789'))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('fails closed on unavailable CRM context', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
    expect((await GET(request('+919123456789'))).status).toBe(503);
  });
});
