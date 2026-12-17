import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { commercial, indiaDate } from './erpnext.mjs';
import { report, saveTarget } from './brief.mjs';

const now = new Date('2026-12-17T18:30:00Z');
const env = {
  WACRM_ERP_ACCOUNT_ID: 'a',
  WACRM_ERP_URL: 'https://erp.example.org',
  WACRM_ERP_KEY: 'key',
  WACRM_ERP_SECRET: 'secret',
  WACRM_ERP_COMPANY: 'Neway',
};
test('India-day boundaries, quote conversion and current balances', async () => {
  assert.equal(indiaDate(now), '2026-12-18');
  const read = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'token key:secret');
    const filters = JSON.parse(url.searchParams.get('filters'));
    assert.deepEqual(filters.slice(0, 2), [
      ['company', '=', 'Neway'],
      ['docstatus', '=', 1],
    ]);
    const quote = url.pathname.endsWith('Quotation');
    if (quote)
      assert.deepEqual(filters[2], [
        'transaction_date',
        'between',
        ['2026-12-12', '2026-12-18'],
      ]);
    const rows = url.pathname.endsWith('Payment%20Entry')
      ? [
          {
            name: 'PAY1',
            paid_to_account_currency: 'INR',
            received_amount: 800,
          },
        ]
      : quote
        ? [
            { name: 'Q1', status: 'Ordered' },
            { name: 'Q2', status: 'Lost' },
          ]
        : [
            {
              name: 'I1',
              customer: 'A',
              currency: 'INR',
              due_date: '2026-12-17',
              outstanding_amount: 200,
            },
            {
              name: 'I2',
              customer: 'A',
              currency: 'INR',
              due_date: '2026-12-18',
              outstanding_amount: 50,
            },
          ];
    const offset = Number(url.searchParams.get('limit_start'));
    return {
      ok: true,
      json: async () => ({ data: rows.slice(offset, offset + 1) }),
    };
  };
  const result = await commercial('a', 7, env, read, now);
  assert.deepEqual(result, {
    company: 'Neway',
    quotes: 2,
    receipts: 800,
    ordered: 1,
    open: 250,
    late: 200,
    customers: [{ customer: 'A', open: 250, late: 200 }],
  });
});
test('no ERP requests outside bound workspace or on insecure origins', async () => {
  let calls = 0;
  const read = async () => {
    calls++;
    throw Error();
  };
  assert.equal(await commercial('b', 7, env, read), null);
  assert.deepEqual(
    await commercial(
      'a',
      7,
      { ...env, WACRM_ERP_URL: 'http://example.com' },
      read
    ),
    { unavailable: true }
  );
  assert.equal(calls, 0);
  assert.deepEqual(await commercial('a', 7, env, read), { unavailable: true });
});
test('report escapes names and keeps financial data and target controls owner-only', () => {
  const b = {
    reps: [
      {
        name: '<script>',
        id: '123',
        today_done: 4,
        daily_followups: 8,
        today_inr: 0,
        daily_won_inr: 0,
        won: 0,
        lost: 0,
        won_inr: 0,
      },
    ],
    risks: [],
    losses: [],
    risk_count: 0,
  };
  const view = (owner) =>
    report(
      { team: [], activity: [], won: 0, lost: 0 },
      7,
      'https://crm.neway.asia',
      b,
      owner,
      null
    );
  assert.match(view(true), /4 \/ 8 · 50%/);
  assert.match(view(true), /Set daily targets/);
  assert.doesNotMatch(view(false), /Set daily targets|ERPNext|<script>|NaN/);
});
test('targets use server account and reject negative input', async () => {
  const writes = [];
  const db = {
    from: () => ({
      upsert: async (row) => {
        writes.push(row);
        return { error: null };
      },
    }),
  };
  const res = {
    writeHead(code) {
      this.code = code;
      return this;
    },
    end() {},
  };
  for (const daily of [-1, 5])
    await saveTarget(
      Readable.from([
        'profile=11111111-1111-1111-1111-111111111111&daily=' +
          daily +
          '&inr=100&account_id=foreign',
      ]),
      res,
      db,
      'local'
    );
  assert.equal(res.code, 303);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].account_id, 'local');
});
