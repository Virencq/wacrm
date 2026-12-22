import { describe, expect, it } from 'vitest';
import { captureSalesEvent, normalizeCustomerCapture } from './customer-capture';

describe('ERPNext-compatible call capture', () => {
  it('accepts legacy calls and explicit location/contact fields without inferring missing details', () => {
    const result=captureSalesEvent({ company:'Sunrise Hospital',name:'Dr Sharma',email:'sales@example.test',
      customer_capture:{address:{city:'Hyderabad',state:'Telangana'},contact:{designation:'Surgeon'}}});
    expect(result).toEqual({customer:{customer_name:'Sunrise Hospital'},
      contact:{full_name:'Dr Sharma',email_id:'sales@example.test',designation:'Surgeon'},
      address:{city:'Hyderabad',state:'Telangana'}});
    expect(captureSalesEvent({})).toEqual({customer:{},contact:{},address:{}});
  });
  it('rejects unverified financial controls and malformed fields without dropping a completed call', () => {
    expect(captureSalesEvent({company:'Sunrise Hospital',customer_capture:{
      customer:{customer_type:'Unknown',default_price_list:'Special',payment_terms:'Credit',gstin:123},
      contact:{designation:'Purchase manager',mobile_no:'+911234567890'},
      address:{city:'Jaipur',state:'Rajasthan'},
    }})).toEqual({customer:{customer_name:'Sunrise Hospital'},contact:{designation:'Purchase manager'},address:{city:'Jaipur',state:'Rajasthan'}});
  });
  it('lets the owner enter or explicitly clear draft fields including commercial defaults', () => {
    expect(normalizeCustomerCapture({customer:{customer_name:'',default_currency:'INR'}},true))
      .toEqual({customer:{customer_name:null,default_currency:'INR'},contact:{},address:{}});
    expect(()=>normalizeCustomerCapture({customer:{customer_type:'Wrong'}},true)).toThrow();
  });
});
