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
        assert.ok(
          ['sales_workspace', 'owner_brief', 'quotation_summary'].includes(name)
        );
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
    assert.equal(queries, role === 'owner' ? 3 : status === 200 ? 2 : 0);
    if (status === 200) assert.match(body, /&lt;script&gt;/);
  });
}

import { accessGate, host } from './access.mjs';
import { generateKeyPair, SignJWT } from 'jose';
test('remote monitoring requires both valid Access identity and matching CRM account', async (t) => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const gate = accessGate(
    { WACRM_ACCESS_TEAM: 'example', WACRM_ACCESS_AUD: 'monitor' },
    publicKey
  );
  const token = (aud, exp) =>
    new SignJWT({ email: 'owner@example.com' })
      .setSubject('a')
      .setProtectedHeader({ alg: 'RS256' })
      .setAudience(aud)
      .setIssuer('https://example.cloudflareaccess.com')
      .setExpirationTime(exp)
      .sign(privateKey);
  let email;
  let role = 'owner';
  const server = adminServer(
    () => ({
      auth: {
        getUser: async () => ({
          data: { user: email ? { email, id: 'a' } : null },
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({ single: () => ({ data: { account_role: role } }) }),
        }),
      }),
      rpc: () => ({ data: { calls: 1, team: [], activity: [] } }),
    }),
    3000,
    gate
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const status = (jwt) =>
    new Promise((resolve, reject) =>
      get(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          headers: { host, 'cf-access-jwt-assertion': jwt },
        },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        }
      ).on('error', reject)
    );
  assert.equal(await status(''), 403);
  assert.equal(await status(await token('wrong', '5m')), 403);
  assert.equal(await status(await token('monitor', 1)), 403);
  const valid = await token('monitor', '5m');
  assert.equal(await status(valid), 401);
  email = 'other@example.com';
  assert.equal(await status(valid), 401);
  email = 'owner@example.com';
  assert.equal(await status(valid), 200);
  for (role of ['admin', 'agent', 'viewer'])
    assert.equal(await status(valid), 403);
});

import { login } from './access.mjs';
import { Readable } from 'node:stream';
test('remote password attempts are bounded per verified email', async () => {
  let calls = 0;
  const db = {
    auth: {
      signInWithPassword: async () => {
        calls++;
        return { error: true };
      },
    },
  };
  async function submit(email, origin = 'https://' + host) {
    const req = Object.assign(Readable.from(['password=invalid']), {
      method: 'POST',
      url: '/login',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
    });
    const res = {
      writeHead(status) {
        this.status = status;
        return this;
      },
      end() {},
    };
    await login(req, res, db, email);
    return res.status;
  }
  assert.equal(await submit('a@example.com', 'https://crm.neway.asia'), 403);
  for (let i = 0; i < 5; i++) assert.equal(await submit('a@example.com'), 401);
  assert.equal(await submit('a@example.com'), 429);
  assert.equal(calls, 5);
  assert.equal(await submit('b@example.com'), 401);
});
