import { describe,it,expect } from 'vitest';
import { CONTACT_IMPORT_HEADERS,parseContactRows } from './parse-contact-xlsx';
describe('ERP contact import',()=>{
 it('maps all standard fields and separates mobile from landline',()=>{
 const row=parseContactRows([[...CONTACT_IMPORT_HEADERS],['+919876543210','A','B','ABC','Company','Dealer','Manager','a@example.com','01112345678','Line 1','Line 2','Jaipur','Rajasthan','302001','India','North','GST','example.com','IndiaMART','Enquiry']]).rows[0];
 expect(row.phone).toBe('+919876543210');expect(row.name).toBe('A B');expect(row.customerCapture?.address).toMatchObject({city:'Jaipur',phone:'01112345678',pincode:'302001'});expect(row.customerCapture?.customer).toMatchObject({customer_name:'ABC',customer_group:'Dealer'});expect(row.leadSource).toBe('IndiaMART');expect(row.notes).toBe('Enquiry');
 });
 it('keeps legacy headers and tags',()=>{const row=parseContactRows([['phone','name','email','company','tags'],['+919876543210','A','a@example.com','ABC','one;two']]).rows[0];expect(row).toMatchObject({phone:'+919876543210',name:'A',company:'ABC',tagNames:['one','two']});});
 it('requires a mobile or legacy phone column',()=>expect(parseContactRows([['Customer Name'],['ABC']]).hasPhoneColumn).toBe(false));
});
