import { expect, it } from 'vitest';
import { outboundRisk } from './outbound-risk';

it('checks template variables, captions and interactive text for payment instructions', () => {
  for (const value of [
    'name@ybl',
    'upi://pay?pa=name@xyz',
    'A/C No. 000012345678',
    'HDFC0001234',
    'name@okaxis',
    'name@u\u200bpi',
  ]) {
    expect(outboundRisk(['9876543210', { buttons: [{ value }] }])).toBe(
      'Payment details blocked'
    );
  }
});
it('flags Indian phone numbers without blocking ordinary quotes', () => {
  expect(outboundRisk(['Call +91 98765-43210'])).toBe(
    'Phone number shared for review'
  );
  expect(
    outboundRisk(['₹1,40,000', 'sales@neway.asia', 'Send your UPI receipt'])
  ).toBeNull();
});
