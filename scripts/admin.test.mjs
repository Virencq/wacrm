import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { adminServer } from './admin.mjs';

for (const [role, status] of [
  [null, 401],
  ['viewer', 403],
  ['agent', 403],
  ['admin', 200],
  ['owner', 200],
]) {
  test('monitoring access for ' + role, async (t) => {
    let queries = 0;
    const server = adminServer(() => ({
      auth: {
        getUser: async () => ({ data: { user: role && { id: 'verified' } } }),
      },
      from: () => ({
        select: () => ({
          eq: (key, id) => {
            assert.equal(key, 'user_id');
            assert.equal(id, 'verified');
            return { single: async () => ({ data: { account_role: role } }) };
          },
        }),
      }),
      rpc: async (name, args) => {
        queries++;
        assert.equal(name, 'sales_workspace');
        assert.deepEqual(args, { p_days: 30 });
        return {
          data: { calls: 0, team: [{ name: '<script>' }], activity: [] },
        };
      },
    }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const res = await new Promise((resolve, reject) =>
      get(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          path: '/?days=30',
          headers: { Host: 'localhost:3001' },
        },
        resolve
      ).on('error', reject)
    );
    let body = '';
    for await (const chunk of res) body += chunk;
    assert.equal(res.statusCode, status);
    assert.equal(queries, status === 200 ? 1 : 0);
    if (status === 200) assert.match(body, /&lt;script&gt;/);
  });
}
