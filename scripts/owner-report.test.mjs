import test from 'node:test';
import assert from 'node:assert/strict';
import { serveBrief } from './owner-report.mjs';
import { accessGate } from './access.mjs';
import { generateKeyPair, SignJWT } from 'jose';

function context(role, email = 'owner@example.com') {
  return {
    role,
    userId: 'a',
    accountId: 'workspace',
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: 'a', email } } }) },
      rpc: async (name) => ({
        data:
          name === 'sales_workspace'
            ? { calls: 1, team: [], activity: [], won: 0, lost: 0 }
            : name === 'owner_brief'
              ? {
                  reps: [{ id: 'agent', name: 'Sample' }],
                  risks: [],
                  losses: [],
                  risk_count: 0,
                }
              : null,
      }),
      from: () => ({
        upsert: async (row) => {
          assert.equal(row.account_id, 'workspace');
          return { error: null };
        },
      }),
    },
  };
}
const host = 'localhost:3000';
const local = 'http://' + host + '/dashboard/brief';
test('report uses the CRM origin and limits management controls', async () => {
  for (const role of ['agent', 'viewer', 'admin', 'owner']) {
    const r = await serveBrief(
      new Request(local, { headers: { host } }),
      context(role)
    );
    assert.match(r.headers.get('cache-control'), /no-store/);
    if (['agent', 'viewer'].includes(role)) {
      assert.equal(r.status, 403);
      continue;
    }
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /href="\/dashboard\/brief\?days=30"/);
    assert.equal(html.includes('action="/dashboard/brief"'), role === 'owner');
    assert.equal(html.includes('ERPNext'), role === 'owner');
  }
  assert.equal(
    (
      await serveBrief(
        new Request(local + '?days=999', { headers: { host } }),
        context('owner')
      )
    ).status,
    400
  );
});
test('only a same-origin owner form can write targets', async () => {
  const post = (role, origin) =>
    serveBrief(
      new Request(local, {
        method: 'POST',
        headers: { host, origin },
        body: new URLSearchParams({
          profile: '11111111-1111-1111-1111-111111111111',
          daily: '5',
          inr: '100',
          days: '30',
        }),
      }),
      context(role)
    );
  assert.equal((await post('owner', 'https://other.example')).status, 403);
  assert.equal((await post('admin', 'http://' + host)).status, 403);
  const ok = await post('owner', 'http://' + host);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/dashboard/brief?days=30#team');
});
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
  const original = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXT_PUBLIC_SITE_URL = 'https://crm.example.com';
  t.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = original;
  });
  const status = async (jwt, role = 'owner', email = 'owner@example.com') =>
    (
      await serveBrief(
        new Request('https://crm.example.com/dashboard/brief', {
          headers: { host: 'crm.example.com', 'cf-access-jwt-assertion': jwt },
        }),
        context(role, email),
        gate
      )
    ).status;
  assert.equal(await status(''), 403);
  assert.equal(await status(await token('wrong', '5m')), 403);
  assert.equal(await status(await token('monitor', 1)), 403);
  const valid = await token('monitor', '5m');
  assert.equal(await status(valid, 'owner', 'other@example.com'), 403);
  assert.equal(await status(valid), 200);
  for (const role of ['admin', 'agent', 'viewer'])
    assert.equal(await status(valid, role), 403);
});
