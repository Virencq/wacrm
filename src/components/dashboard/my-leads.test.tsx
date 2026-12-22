import { vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MyLeads, type Lead, type PersonalQueue } from './my-leads';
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
function render(queue: Lead[]) {
  const data: PersonalQueue = {
    open: 1,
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
  return renderToStaticMarkup(
    <MyLeads
      data={data}
      filter="due"
      busy={false}
      error={false}
      offset={0}
      pageSize={25}
      version={0}
      choose={vi.fn()}
      refresh={vi.fn()}
      edit={vi.fn()}
      action={vi.fn()}
      page={vi.fn()}
    />
  );
}
describe('employee lead queue', () => {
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
    expect(html.indexOf('Customer requires two electric OT tables')).toBeLessThan(html.indexOf('12345678'));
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
  it('offers a way back from an empty due queue', () =>
    expect(render([])).toContain('Show all leads'));
});
