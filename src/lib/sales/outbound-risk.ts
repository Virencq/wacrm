// Examine user-supplied strings only. IDs and numeric object keys are not text.
// These are indicators for review, not proof of intent.
export function outboundRisk(fields: unknown[]) {
  const stack = [...fields];
  let phone = false;
  while (stack.length) {
    const item = stack.pop();
    if (item && typeof item === 'object') {
      for (const value of Object.values(item)) stack.push(value);
      continue;
    }
    if (typeof item !== 'string') continue;
    const text = item.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
    if (
      /upi:\/\/|\b(?:paytm\.me|rzp\.io|pay\.google\.com)\/|[\w.-]+@(?:upi|[a-z]+bank|ybl|ibl|axl|paytm|oksbi|okhdfcbank|okicici|okaxis|apl|ptyes|fam|gpay)\b(?!\.)|\b[A-Z]{4}0[A-Z0-9]{6}\b|(?:account|a\/c|खाता)\s*(?:number|no\.?|नंबर)?[\s:#-]*(?:\d[ -]?){8,}/i.test(
        text
      )
    ) {
      return 'Payment details blocked';
    }
    if (/(?:^|[^0-9])(?:\+?91[ -]?)?[6-9](?:[ .-]?\d){9}(?!\d)/.test(text))
      phone = true;
  }
  return phone ? 'Phone number shared for review' : null;
}
