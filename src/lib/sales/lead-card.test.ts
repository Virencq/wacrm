import { describe, expect, it } from 'vitest';
import { leadCard } from './lead-card';
const base = { title:'Electric OT Table', contact_name:'+919876543210', company:'Sunrise Hospital', phone:'+919876543210', phone_opted_out_at:null };
describe('requirement-first lead card', () => {
  it('uses the known requirement, customer master identity, location, and quote state', () => {
    expect(leadCard({...base,customer_context:{customer_name:'Sunrise Hospital',contact_name:'Dr Sharma',designation:'Surgeon',city:'Jaipur',state:'Rajasthan'},quotation_state:'issued'}))
      .toMatchObject({heading:'Electric OT Table',people:['Sunrise Hospital','Dr Sharma','Surgeon','Jaipur, Rajasthan'],quote:'Quote issued',phone:base.phone});
  });
  it('surfaces recorded enquiry when the deal has only a phone or generic title', () => {
    const card=leadCard({...base,title:'Phone enquiry',enquiry_notes:'Customer requires an orthopaedic OT table.\n\nLater callback note.'});
    expect(card.heading).toBe('Orthopaedic OT table (confirm)');
    expect(card.useEnquiryHeadline).toBe(true);
    expect(card.fullNotes).toContain('Later callback note.');
    expect(card.preview).toBe('Customer requires an orthopaedic OT table.');
  });
  it('does not guess a missing product, quotation, or customer and suppresses phone-only identity for opt-outs', () => {
    expect(leadCard({...base,title:base.phone,company:null,phone:null,phone_opted_out_at:'2026-12-20'}))
      .toMatchObject({heading:'Requirement to confirm',people:[],quote:null,phone:null});
    expect(leadCard({...base,title:'Phone enquiry',enquiry_notes:'Call completed.'}).heading).toBe('Requirement to confirm');
    expect(leadCard({...base,quotation_state:null}).quote).toBe('No quotation yet');
    expect(leadCard({...base,quotation_state:'pending'}).quote).toBe('Quote awaiting approval');
  });
});

describe('recorded call display', () => {
  it('keeps system metadata out of the heading and preview', () => {
    const title = 'AgentsOS call #39 · 2026-12-19T09:50:27Z Price enquiry · Caller: I am interested in purchasing an electric water table. Please arrange the quotation and call back tomorrow. Recording and transcript (sign in): https://example.test/run/39';
    const card = leadCard({ ...base, title, enquiry_notes: title });
    expect(card.heading).toBe('Electric water table (confirm)');
    expect(card.preview).toContain('Please arrange the quotation');
    expect(card.preview).not.toContain('https://');
    expect(card.fullNotes).toContain('AgentsOS call #39');
  });
  it('does not invent a product from an unclear transcript', () => {
    const card = leadCard({ ...base, title: 'AgentsOS call #40 · Caller: I am looking for Neurology Autistable. Recording and transcript (sign in): https://example.test' });
    expect(card.heading).toBe('Requirement to confirm');
    expect(card.preview).toBe('I am looking for Neurology Autistable.');
  });
});

describe('sales execution details', () => {
  it('shows customer type, latest call, safe issued amount and quote follow-up', () => {
    const card = leadCard({...base, customer_context:{customer_type:'Dealer'}, quotation_state:'issued',
      last_issued_quote:{total_paise:13440000,issued_at:'2026-12-20',valid_till:'2027-01-04'},
      latest_call:{summary:'Caller: Needs quotation for two OT tables. Recording and transcript: https://example.test',at:'2026-12-21T10:00:00Z'},
      last_follow_up_at:'2026-12-22T10:00:00Z'});
    expect(card.people).toContain('Dealer');
    expect(card.callSummary).toBe('Needs quotation for two OT tables.');
    expect(card.recordedAt).toBe('2026-12-22T10:00:00Z');
    expect(card.quoteTotal).toBe(13440000);
    expect(card.nextAction).toContain('Follow up on the quotation');
  });
  it('does not invent a price and puts opt-out before quotation follow-up', () => {
    expect(leadCard({...base,phone_opted_out_at:'2026-12-21',quotation_state:'issued'}))
      .toMatchObject({quoteTotal:null,nextAction:'Do not call. Review permitted follow-up with owner.',phone:null});
    expect(leadCard({...base,quotation_state:'pending'}).nextAction).toContain('owner approval');
  });
});

describe('guided next actions and missing identity', () => {
  it('recommends quotation preparation for the recorded request, without guessing the product', () => {
    const card = leadCard({...base,title:'Phone enquiry',company:null,enquiry_notes:'I need an electric OT table. Please arrange the quotation and call back tomorrow.',bucket:0});
    expect(card.nextAction).toBe('Confirm product requirement and prepare quotation.');
    expect(card.missingCustomer).toEqual(['Company','City']);
  });
  it('keeps approval and opt-out rules ahead of recorded requests', () => {
    const request = {...base,enquiry_notes:'Please send quotation.'};
    expect(leadCard({...request,quotation_state:'pending'}).nextAction).toContain('owner approval');
    expect(leadCard({...request,phone_opted_out_at:'2026-12-23'}).nextAction).toContain('Do not call');
    expect(leadCard({...base,enquiry_notes:'Do not send a quotation.',bucket:0}).nextAction).not.toContain('prepare quotation');
  });
});

describe('owner-assigned customers', () => {
  it('shows owner instructions without inventing a customer enquiry', () => {
    const card = leadCard({...base, title: 'Sunrise Hospital', enquiry_notes: 'Owner instruction: Call and introduce OT lights.', bucket: 0});
    expect(card.ownerInstruction).toBe('Call and introduce OT lights.');
    expect(card.preview).toBe('');
    expect(card.useEnquiryHeadline).toBe(false);
  });
  it('preserves customer enquiry and uses the most recent owner instruction', () => {
    const card = leadCard({...base, enquiry_notes: 'Customer needs an OT table.\n\nOwner instruction: Call today.\n\nOwner instruction: Confirm delivery date.'});
    expect(card.preview).toBe('Customer needs an OT table.');
    expect(card.ownerInstruction).toBe('Confirm delivery date.');
    expect(card.fullNotes).toContain('Call today.');
  });
});
