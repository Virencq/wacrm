import { describe, expect, it } from 'vitest';
import { validateSalesEvent } from './agentsos-event';
import { signedInRunLink } from './run-link';

const account = '11111111-1111-1111-1111-111111111111';
const base = {
  account_id: account,
  event_id: 'a'.repeat(64),
  phone: '+919123456789',
  stage: 'qualified',
  summary: 'Enquiry for OT table',
  started_at: '2026-12-17T10:00:00+05:30',
  follow_up: '2026-12-18T12:00:00+05:30',
  link: 'http://localhost:3005/workflow/2/run/5',
};
describe('AgentsOS sales event contract', () => {
  it('accepts the migration 062 payload without new fields', () => {
    expect(validateSalesEvent(base, account)).toMatchObject({
      stage: 'qualified',
      status: 'completed',
      duration_seconds: 0,
      started_at: '2026-12-17T04:30:00.000Z',
    });
  });
  it('captures ERPNext draft fields and keeps the caller phone authoritative', () => {
    expect(validateSalesEvent({...base,company:'Sunrise Hospital',customer_capture:{
      contact:{designation:'Purchase manager',mobile_no:'+919000000000'},
      address:{city:'Jaipur',state:'Rajasthan'},
    }},account)).toMatchObject({phone:base.phone,customer_capture:{
      customer:{customer_name:'Sunrise Hospital'},contact:{designation:'Purchase manager'},
      address:{city:'Jaipur',state:'Rajasthan'},
    }});
  });
  it('accepts optional deal title and lead rating without changing the account', () => {
    expect(validateSalesEvent({
      ...base, deal_title: 'Electric OT table – Quotation', lead_temperature: 'warm',
    }, account)).toMatchObject({
      account_id: account, deal_title: 'Electric OT table – Quotation', lead_temperature: 'warm',
    });
  });
  it('rejects malformed or non-sales enhancement fields', () => {
    for (const patch of [
      { lead_temperature: 'urgent' },
      { lead_temperature: ['hot'] },
      { deal_title: 'x'.repeat(201) },
      { stage: 'opt_out', lead_temperature: 'warm' },
      { stage: 'note', deal_title: 'Quotation' },
    ]) expect(validateSalesEvent({ ...base, ...patch }, account)).toBeNull();
  });
  it('accepts a valid dialer identity on an explicit call and rejects malformed or unattributed identities', () => {
    const id = '22222222-2222-2222-2222-222222222222';
    const employee = '33333333-3333-3333-3333-333333333333';
    expect(validateSalesEvent({...base, deal_id: id, dialed_by: employee}, account)).toMatchObject({dialed_by: employee});
    expect(validateSalesEvent({...base, dialed_by: employee}, account)).toBeNull();
    expect(validateSalesEvent({...base, deal_id: id, dialed_by: 'bad'}, account)).toBeNull();
  });
  it('supports attempted calls without requiring a recording link', () => {
    expect(
      validateSalesEvent(
        { ...base, stage: 'note', status: 'no_answer', link: null },
        account
      )
    ).toMatchObject({ status: 'no_answer', link: null });
    expect(
      validateSalesEvent({ ...base, status: 'no_answer' }, account)
    ).toBeNull();
  });
  it('rejects invalid phones, wrong accounts and malformed fields', () => {
    for (const patch of [
      { account_id: 'foreign' },
      { event_id: 'short' },
      { phone: '919123456789' },
      { stage: 'won' },
      { summary: '   ' },
      { duration_seconds: -1 },
      { duration_seconds: '300' },
      { ended_at: '2026-12-16' },
      { follow_up: 'not a date' },
      { link: 'https://x.test/workflow/2/run/5?token=secret' },
    ])
      expect(validateSalesEvent({ ...base, ...patch }, account)).toBeNull();
  });
  it('accepts only signed-in run URLs (no stored credentials/tokens)', () => {
    expect(signedInRunLink('https://agents.example.com/workflow/2/run/5')).toBe(
      'https://agents.example.com/workflow/2/run/5'
    );
    for (const url of [
      'javascript:alert(1)',
      'https://a:b@agents.example.com/workflow/2/run/5',
      'http://agents.example.com/workflow/2/run/5',
      'https://agents.example.com/workflow/2/run/5#private',
      'https://agents.example.com/login',
    ])
      expect(signedInRunLink(url)).toBeNull();
  });
  it('requires an explicit matching due date for AI completion and preserves timestamp precision', () => {
    const id = '22222222-2222-2222-2222-222222222222',
      expected = '2026-12-18T12:00:00.123456+05:30';
    expect(
      validateSalesEvent(
        { ...base, stage: 'note', follow_up_deal_id: id },
        account
      )
    ).toBeNull();
    expect(
      validateSalesEvent(
        { ...base, follow_up_deal_id: id, expected_follow_up_at: expected },
        account
      )
    ).toBeNull();
    expect(
      validateSalesEvent(
        {
          ...base,
          stage: 'note',
          follow_up_deal_id: id,
          expected_follow_up_at: expected,
        },
        account
      )
    ).toMatchObject({ follow_up_deal_id: id, expected_follow_up_at: expected });
  });
});


