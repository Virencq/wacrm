/**
 * The India-region dialer consumes a plain customer number, never a credential
 * or an arbitrary SIP address. WACRM stores E.164 numbers as digits-only too.
 */
export function buildAndroidDialIntent(phone: string): string | null {
  const raw = phone.trim();
  if (!/^[+0-9 ()-]+$/.test(raw)) return null;
  const compact = raw.replace(/[ ()-]/g, '');
  const match = /^\+?(91[1-9][0-9]{9})$/.exec(compact);
  if (!match) return null;
  const number = '+' + match[1];
  return `intent://dial?number=${encodeURIComponent(number)}#Intent;scheme=wacrm-dialer;package=com.plivo.plivosimplequickstart;end`;
}

export function isAndroidPhone(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}
