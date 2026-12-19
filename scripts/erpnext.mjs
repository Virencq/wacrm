// Never send ERP data to an unbound workspace or follow redirects with a token.
export const indiaDate = (date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
export async function commercial(
  account,
  days,
  env = process.env,
  read = fetch,
  now = new Date()
) {
  if (!account || account !== env.WACRM_ERP_ACCOUNT_ID) return null;
  try {
    const base = new URL(env.WACRM_ERP_URL);
    const company = env.WACRM_ERP_COMPANY;
    const key = env.WACRM_ERP_KEY,
      secret = env.WACRM_ERP_SECRET;
    if (
      base.protocol !== 'https:' ||
      base.username ||
      base.password ||
      !company ||
      !key ||
      !secret
    )
      throw Error();
    const signal = AbortSignal.timeout(5000);
    async function list(type, fields, filters) {
      const rows = [];
      const seen = new Set();
      for (let start = 0; start < 5000;) {
        const url = new URL('/api/resource/' + encodeURIComponent(type), base);
        url.search = new URLSearchParams({
          fields: JSON.stringify(['name', ...fields]),
          filters: JSON.stringify([
            ['company', '=', company],
            ['docstatus', '=', 1],
            ...filters,
          ]),
          limit_start: String(start),
          limit_page_length: '200',
          order_by: 'name asc',
        });
        const r = await read(url, {
          headers: { Authorization: 'token ' + key + ':' + secret },
          redirect: 'error',
          signal,
        });
        if (!r.ok) throw Error();
        const { data } = await r.json();
        if (!Array.isArray(data)) throw Error();
        if (!data.length) return rows;
        for (const row of data) {
          if (
            !row.name ||
            seen.has(row.name) ||
            fields.some((k) => !(k in row))
          )
            throw Error();
          seen.add(row.name);
          rows.push(row);
        }
        start += data.length;
      }
      throw Error('Result too large');
    }
    const today = indiaDate(now);
    const start = indiaDate(new Date(now.getTime() - (days - 1) * 86400000));
    const [quotes, invoices, payments] = await Promise.all([
      list(
        'Quotation',
        ['status'],
        [['transaction_date', 'between', [start, today]]]
      ),
      list(
        'Sales Invoice',
        ['customer', 'due_date', 'outstanding_amount', 'currency'],
        [['outstanding_amount', '>', 0]]
      ),
      list(
        'Payment Entry',
        ['received_amount', 'paid_to_account_currency'],
        [
          ['party_type', '=', 'Customer'],
          ['payment_type', '=', 'Receive'],
          ['posting_date', 'between', [start, today]],
        ]
      ).catch(() => null),
    ]);
    const receipts = payments?.every(
      (p) =>
        p.paid_to_account_currency === 'INR' &&
        Number.isFinite(Number(p.received_amount)) &&
        p.received_amount > 0
    )
      ? payments.reduce(
          (sum, p) => sum + Math.round(Number(p.received_amount) * 100),
          0
        ) / 100
      : null;
    const balances = new Map();
    for (const i of invoices) {
      if (
        i.currency !== 'INR' ||
        !Number.isFinite(Number(i.outstanding_amount)) ||
        !(i.outstanding_amount > 0) ||
        !i.customer ||
        !i.due_date
      )
        throw Error();
      const b = balances.get(i.customer) ?? {
        customer: i.customer,
        open: 0,
        late: 0,
      };
      const amount = Math.round(i.outstanding_amount * 100) / 100;
      b.open += amount;
      if (i.due_date < today) b.late += amount;
      balances.set(i.customer, b);
    }
    const customers = [...balances.values()].sort(
      (a, b) => b.late - a.late || b.open - a.open
    );
    return {
      company,
      receipts,
      quotes: quotes.length,
      ordered: quotes.filter((q) => q.status === 'Ordered').length,
      customers: customers.slice(0, 10),
      open: customers.reduce((s, b) => s + b.open, 0),
      late: customers.reduce((s, b) => s + b.late, 0),
    };
  } catch {
    return { unavailable: true };
  }
}
