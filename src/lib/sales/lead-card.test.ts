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
    expect(card.heading).toBe('Customer requires an orthopaedic OT table.');
    expect(card.useEnquiryHeadline).toBe(true);
    expect(card.fullNotes).toContain('Later callback note.');
    expect(card.preview).toBe('');
  });
  it('does not guess a missing product, quotation, or customer and suppresses phone-only identity for opt-outs', () => {
    expect(leadCard({...base,title:base.phone,company:null,phone:null,phone_opted_out_at:'2026-12-20'}))
      .toMatchObject({heading:'Requirement to confirm',people:[],quote:null,phone:null});
    expect(leadCard({...base,title:'Phone enquiry',enquiry_notes:'Call completed.'}).heading).toBe('Requirement to confirm');
    expect(leadCard({...base,quotation_state:null}).quote).toBe('No quotation yet');
    expect(leadCard({...base,quotation_state:'pending'}).quote).toBe('Quote awaiting approval');
  });
});
