import { describe, expect, it } from 'vitest';
import { buildAndroidDialIntent, isAndroidPhone } from './android-dialer';

describe('WACRM Android dialer handoff', () => {
  it('builds a package-targeted Android intent containing only the encoded customer number', () => {
    const expected = 'intent://dial?number=%2B919876543210#Intent;scheme=wacrm-dialer;package=com.plivo.plivosimplequickstart;end';
    expect(buildAndroidDialIntent('+91 98765-43210')).toBe(expected);
    expect(buildAndroidDialIntent('919876543210')).toBe(expected);
  });
  it('does not reinterpret ambiguous, international or malicious destination values', () => {
    for (const phone of ['', '9876543210', '+12025550123', '+919876543210;scheme=bad', 'sip:123@app.plivo.com', '112']) {
      expect(buildAndroidDialIntent(phone)).toBeNull();
    }
  });
  it('targets Android rather than desktop or iOS', () => {
    expect(isAndroidPhone('Mozilla/5.0 (Linux; Android 16) Chrome')).toBe(true);
    expect(isAndroidPhone('Mozilla/5.0 (Windows NT 10.0) Chrome')).toBe(false);
    expect(isAndroidPhone('Mozilla/5.0 (iPhone) Safari')).toBe(false);
  });
});
