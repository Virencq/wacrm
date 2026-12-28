import { vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useState: vi.fn(actual.useState), useRef: vi.fn(actual.useRef), useEffect: vi.fn(actual.useEffect) };
});
import { useEffect, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { advancesBrowserCall, browserFailureLabel, CallPanel, MyLeads, type Lead, type PersonalQueue } from './my-leads';
const item: Lead = {
  id: '1',
  title: 'OT table',
  company: 'Hospital',
  contact_name: 'Test buyer',
  phone: '12345678',
  phone_opted_out_at: null,
  stage: 'Qualified',
  follow_up_at: '2026-12-18T03:30:00Z',
  agentsos_link: null,
  updated_at: '2026-12-17',
  last_note: 'Send quote',
  enquiry_notes: 'Customer requires two electric OT tables for general surgery.',
  customer_context: { customer_name: 'Sunrise Hospital', contact_name: 'Test buyer', city: 'Jaipur', state: 'Rajasthan', designation: 'Purchase manager' },
  quotation_state: 'issued',
  lead_temperature: 'hot',
  bucket: 0,
};
function queueData(queue: Lead[]): PersonalQueue {
  return {
    open: 1,
    new: 1, overdue: 1, quoted: 1, approval: 0,
    target: { daily_followups: 8, daily_won_inr: 100000 }, won_today_inr: 50000,
    due: 1,
    today: 0,
    hot: 1,
    warm: 0,
    cold: 0,
    unrated: 0,
    unscheduled: 0,
    completed: 2,
    queue_total: queue.length,
    queue,
  };
}

function render(queue: Lead[], query = '') {
  return renderToStaticMarkup(
    <MyLeads
      data={queueData(queue)}
      filter="due"
      busy={false}
      error={false}
      offset={0}
      pageSize={25}
      version={0}
      query={query}
      onSearch={vi.fn()}
      choose={vi.fn()}
      refresh={vi.fn()}
      edit={vi.fn()}
      action={vi.fn()}
      page={vi.fn()}
    />
  );
}
describe('employee lead queue', () => {
  it.each([item, { ...item, follow_up_at: null }])(
    'refreshes on call end without opening the manual outcome form',
    (lead) => {
      const refresh = vi.fn();
      const action = vi.fn();
      vi.mocked(useState)
        .mockReturnValueOnce([{ id: lead.id, name: lead.company, phone: lead.phone }, vi.fn()]);
      vi.useFakeTimers();
      vi.mocked(useRef).mockReturnValueOnce({current: refresh}).mockReturnValueOnce({current: []});
      vi.mocked(useEffect).mockImplementationOnce(() => {});
      // Inspect the rendered CallPanel callback without making a real phone call.
      const tree = MyLeads({
        data: queueData([lead]), filter: 'due', busy: false, error: false,
        offset: 0, pageSize: 25, version: 0, choose: vi.fn(), refresh,
        edit: vi.fn(), action, page: vi.fn(), query: '', onSearch: vi.fn(),
      });
      const panel = tree.props.children[0];
      panel.props.onCallEnded();
      expect(refresh).toHaveBeenCalledOnce();
      expect(action).not.toHaveBeenCalled();
      vi.advanceTimersByTime(5000);
      expect(refresh).toHaveBeenCalledTimes(2);
      vi.clearAllTimers();
      vi.useRealTimers();
    },
  );
  it('shows the next action, context and manual phone controls', () => {
    const html = render([item]);
    for (const label of [
      'My leads',
      'Hot',
      'Warm',
      'Cold',
      'Not rated',
      'Send quote',
      '12345678',
      'Record outcome',
      'Reschedule',
    ])
      expect(html).toContain(label);
    expect(html).not.toContain('Employee accountability');
    expect(html).toContain('>Call</button>');
    expect(html).not.toContain('href="tel:');
  });
  it('puts the product ahead of the customer identity and shows essential context without expanding', () => {
    const html = render([item]);
    expect(html.indexOf('OT table')).toBeLessThan(html.indexOf('Sunrise Hospital'));
    for (const label of ['Jaipur, Rajasthan', 'Purchase manager', 'two electric OT tables', 'Quote issued', 'Last follow-up:', 'Next follow-up', 'Quotation'])
      expect(html).toContain(label);
  });
  it('uses the recorded enquiry for a generic product title instead of promoting the phone', () => {
    const html = render([{ ...item, title: 'Phone enquiry', contact_name: item.phone, company: null, customer_context: null, quotation_state: null }]);
    expect(html).toContain('Recorded enquiry');
    expect(html).toContain('Customer requires two electric OT tables');
    expect(html).toContain('No quotation yet');
    expect(html.indexOf('Two electric OT tables (confirm)')).toBeLessThan(html.indexOf('12345678'));
  });
  it('does not expose a phone masquerading as the name for an opted-out lead', () => {
    const html=render([{ ...item,title:'Phone enquiry',contact_name:'+919876543210',phone:null,phone_opted_out_at:'2026-12-17',customer_context:null }]);
    expect(html).toContain('Do not call');
    expect(html).not.toContain('+919876543210');
  });
  it('suppresses opted-out numbers and only schedules unscheduled leads', () => {
    const html = render([
      {
        ...item,
        phone_opted_out_at: '2026-12-17',
        follow_up_at: null,
        bucket: 2,
      },
    ]);
    expect(html).toContain('Do not call');
    expect(html).not.toContain('12345678');
    expect(html).not.toContain('>Call</button>');
    expect(html).toContain('Schedule follow-up');
    expect(html).not.toContain('Record outcome');
  });
  it('shows actionable counts, targets, issued quote total and latest recorded call', () => {
    const html = render([{...item, latest_call:{summary:'Needs two tables by next month',at:'2026-12-21T09:00:00Z'},
      last_issued_quote:{total_paise:13440000,issued_at:'2026-12-20',valid_till:'2027-01-04'}}]);
    for (const text of ['New enquiries today', 'Quoted leads', 'My daily targets', 'Last issued quote (before GST)', '1,34,400', 'Latest recorded call', 'Needs two tables by next month', 'Recommended next action', 'Follow up on the quotation'])
      expect(html).toContain(text);
  });
  it('shows missing identity and uses assignment-authorized call media links', () => {
    const html = render([{...item, company:null, customer_context:null, agentsos_link:'https://agentos.example.test/workflow/1/run/1'}]);
    expect(html).toContain('Company &amp; City to confirm');
    expect(html).toContain('/api/agentos/media?deal=1&amp;artifact=recording');
    expect(html).toContain('/api/agentos/media?deal=1&amp;artifact=transcript');
  });
  it('displays server-matched leads even when the query is formatted differently', () => {
    const html = render([item], '1234-5678');
    expect(html).toContain('1 matching lead');
    expect(html).toContain('12345678');
    expect(html).not.toContain('No leads on this page');
  });
  it('reports no matching assigned leads rather than only the current page', () => {
    const html = render([], 'neway');
    expect(html).toContain('0 matching leads');
    expect(html).toContain('No assigned leads match');
    expect(html).toContain('Clear search');
  });
  it('offers a way back from an empty due queue', () =>
    expect(render([])).toContain('Show all leads'));
});


describe('browser dialer', () => {
  const caps = {browserAudio: true, browserHangup: true, singleLegBrowser: true, registeredPhone: false};
  function panel(run: number | null, ending: boolean, finished: boolean, audioLost = false) {
    const state = [false, run, run ? 'browser' : null, ending ? 'Call ended · saving call details…' : '', false, false, finished,
      false, false, ending ? null : run ? Date.now() : null, 0, caps, 'browser', ending, false, audioLost];
    for (const value of state) vi.mocked(useState).mockReturnValueOnce([value, vi.fn()]);
    return renderToStaticMarkup(<CallPanel id="1" name="Hospital" phone="12345" employeeName="Kamal" close={vi.fn()}
      nextLead={{id:'2',name:'Next hospital',phone:'6789'}} onDialNext={vi.fn()} />);
  }
  it('uses simple sales language and the signed-in employee name', () => {
    const html = panel(null, false, false);
    expect(html).toContain('Sales Phone');
    expect(html).toContain('Calling as Kamal');
    expect(html).toContain('Call customer');
    expect(html).not.toContain('1-leg');
  });
  it('hides hangup and new-call controls while ended audio is being finalized', () => {
    const html = panel(42, true, false);
    expect(html).toContain('saving call details');
    expect(html).not.toContain('Hang up');
    expect(html).not.toContain('Call customer');
    expect(html).not.toContain('Keypad');
    const close = html.match(/<button\b[^>]*>Close<\/button>/)?.[0];
    expect(close).toBeDefined();
    expect(close).not.toMatch(/\sdisabled(?:=""|(?=\s|>))/);
  });
  it('allows dismissal when audio is lost but prevents redial until completion', () => {
    const html = panel(42, false, false, true);
    const close = html.match(/<button\b[^>]*>Close<\/button>/)?.[0];
    expect(close).toBeDefined();
    expect(close).not.toMatch(/\sdisabled(?:=""|(?=\s|>))/);
    expect(html).toContain('Call completion is not yet confirmed');
    expect(html).not.toContain('Call customer');
    expect(html).not.toContain('Keypad');
  });
  it('prevents closing a live call', () => {
    const html = panel(42, false, false);
    expect(html.match(/<button\b[^>]*>Close<\/button>/)?.[0]).toMatch(/\sdisabled(?:=""|(?=\s|>))/);
  });
  it('shows an actionable network timeout and does not expose unknown failure details', () => {
    expect(browserFailureLabel('WEBRTC_CONNECT_TIMEOUT')).toContain('audio network connection timed out');
    expect(browserFailureLabel('PROVIDER_403')).toContain('(403)');
    expect(browserFailureLabel('unknown details')).toBe('Call failed');
  });
  it('allows the next call after backend confirmation', () => {
    const html = panel(null, false, true);
    expect(html).toContain('Call again');
    expect(html).toContain('Call next customer');
    expect(html).not.toContain('Hang up');
  });
});


describe('browser status fallback', () => {
  it('accepts a later authenticated status even with an open signaling socket', () => {
    expect(advancesBrowserCall('requested', 'ringing')).toBe(true);
    expect(advancesBrowserCall('requested', 'connected')).toBe(true);
    expect(advancesBrowserCall('answered', 'connected')).toBe(true);
  });
  it('does not regress a connected call to an earlier database state', () => {
    expect(advancesBrowserCall('connected', 'requested')).toBe(false);
    expect(advancesBrowserCall('connected', 'answered')).toBe(false);
    expect(advancesBrowserCall('ringing', 'ringing')).toBe(false);
    expect(advancesBrowserCall('connected', 'unknown')).toBe(false);
  });
});
