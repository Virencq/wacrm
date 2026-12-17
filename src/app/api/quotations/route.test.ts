import { expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({ role: 'agent' }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ role: auth.role, userId: 'u', accountId: 'a' }),
  ForbiddenError: class extends Error {},
  UnauthorizedError: class extends Error {},
  toErrorResponse: () => new Response(null, { status: 403 }),
}));
import { POST } from './route';
it('blocks non-owner approval, rejection and reconciliation before elevated access', async () => {
  for (const role of ['agent', 'admin', 'viewer']) {
    auth.role = role;
    for (const action of ['approve', 'reject', 'reconcile']) {
      const res = await POST(
        new Request('https://crm.example.org/api/quotations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action,
            id: '00000000-0000-0000-0000-000000000001',
          }),
        })
      );
      expect(res.status).toBe(403);
    }
  }
});
