const escape = (value) =>
  String(value ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
function table(headings, rows) {
  return (
    '<div><table><thead><tr>' +
    headings.map((h) => '<th>' + h + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (row) =>
          '<tr>' +
          row
            .map(
              (v, i) =>
                '<td data-label="' +
                headings[i] +
                '"><span>' +
                escape(v) +
                '</span></td>'
            )
            .join('') +
          '</tr>'
      )
      .join('') +
    '</tbody></table></div>'
  );
}
const money = (n) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(n);
const pct = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '—');
const stamp = (v) =>
  v
    ? new Date(v).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
const goal = (n, t, format = String) =>
  format(n) +
  (Number(t) > 0 ? ' / ' + format(t) + ' · ' + pct(n, t) : ' · no target');

export async function saveTarget(req, db, account, headers = {}) {
  const reader = req.body?.getReader();
  if (!reader) return new Response('Missing target', { status: 400, headers });
  let body = '';
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (body.length + value.length > 1024) {
      await reader.cancel();
      return new Response('Target too large', { status: 413, headers });
    }
    body += decoder.decode(value);
  }
  const form = new URLSearchParams(body);
  const profile = form.get('profile'),
    daily = form.get('daily'),
    inr = form.get('inr');
  if (
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(profile) ||
    !/^\d{1,5}$/.test(daily) ||
    Number(daily) > 10000 ||
    !/^\d{1,13}(\.\d{1,2})?$/.test(inr)
  )
    return new Response('Invalid target', { status: 400, headers });
  const { error } = await db.from('sales_targets').upsert(
    {
      account_id: account,
      profile_id: profile,
      daily_followups: Number(daily),
      daily_won_inr: Number(inr),
    },
    { onConflict: 'account_id,profile_id' }
  );
  if (error)
    return new Response(
      'Cannot save target. Check employee and owner permissions.',
      { status: 403, headers }
    );
  const days = ['1', '7', '30', '90'].includes(form.get('days'))
    ? form.get('days')
    : '7';
  return new Response(null, {
    status: 303,
    headers: {
      ...headers,
      Location: '/dashboard/brief?days=' + days + '#team',
    },
  });
}

function targets(reps, days) {
  return `<details><summary>Set daily targets</summary><p>Use zero to clear a target. Targets repeat each day.</p>${reps.map((r) => `<form class="target" action="/dashboard/brief" method="post"><strong>${escape(r.name)}</strong><input type="hidden" name="profile" value="${r.id}"><input type="hidden" name="days" value="${days}"><label>Follow-ups <input name="daily" type="number" min="0" max="10000" required value="${Number(r.daily_followups)}"></label><label>Won ₹ <input name="inr" type="number" min="0" step="0.01" required value="${Number(r.daily_won_inr)}"></label><button>Save</button></form>`).join('')}</details>`;
}

function finance(erp, days) {
  if (!erp) return '<p>ERPNext is not connected to this workspace.</p>';
  if (erp.unavailable)
    return '<p>ERPNext unavailable. Check the connection, permissions and invoice currencies.</p>';
  return `<p>${escape(erp.company)} · Submitted quotes and customer payment entries from the last ${days} calendar days, including today. Balances cover all open INR invoices.</p>
 ${table(['Quotes', 'Ordered', 'Conversion', 'Receipts', 'Outstanding', 'Past due'], [[erp.quotes, erp.ordered, pct(erp.ordered, erp.quotes), erp.receipts == null ? 'Unavailable' : money(erp.receipts), money(erp.open), money(erp.late)]])}
 ${
   erp.customers.length
     ? table(
         ['Customer · top 10 by overdue balance', 'Outstanding', 'Past due'],
         erp.customers.map((c) => [c.customer, money(c.open), money(c.late)])
       )
     : ''
 }`;
}

function discounts(summary, url) {
  const link = `<a href="${url}/quotations">Review quotations in WACRM</a>`;
  if (!Array.isArray(summary?.staff)) return link + ' · Summary unavailable';
  return `<h2>Quotation approvals · ${summary.pending} waiting</h2>${link} · ${summary.review} issuing or under review
 ${
   summary.staff.length
     ? '<p>Latest issued revision per deal in this period · before GST</p>' +
       table(
         ['Employee', 'Quotes', 'List value', 'Discount', 'Net quoted'],
         summary.staff.map((r) => [
           r.employee,
           r.quotes,
           money(r.gross),
           money(r.gross - r.net),
           money(r.net),
         ])
       )
     : ''
 }`;
}
export function report(d, days, url, b, owner, erp, quotes) {
  const ready = Array.isArray(b?.reps);
  const reps = ready ? b.reps : [];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WACRM · Daily sales brief</title>
<style>
*{box-sizing:border-box}body{background:#f3f6f8;color:#182f42;font:15px/1.5 system-ui;max-width:1120px;margin:auto;padding:clamp(14px,4vw,42px)}nav,.target{display:flex;align-items:center;flex-wrap:wrap;gap:12px}nav a:first-child{margin-right:auto;font-weight:bold}nav a,button{padding:7px 10px;border-radius:8px}button,[aria-current]{background:#075e54;color:white;border:0}button,summary{cursor:pointer}a,summary{color:#00685c;font-weight:600}h1{margin-bottom:0;font-size:clamp(26px,5vw,38px)}h2{font-size:20px;margin:26px 0 6px}p{color:#476071;margin:5px 0 12px}div,details,article{background:white;border-radius:12px;border:1px solid #dee7eb}div{overflow:auto;margin:12px 0}table{border-collapse:collapse;text-align:left;width:100%}th,td{padding:12px;white-space:nowrap;border-bottom:1px solid #edf1f5}th{background:#e9f1f2;font-size:13px}section{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}article,details{padding:14px}b{display:block;font-size:28px}.warn{color:#a13c13;background:#fff4ea}.target{padding:12px 0;border-bottom:1px solid #ddd}.target strong{flex:1}input{width:108px;padding:8px;border:1px solid #aaa;border-radius:6px}@media(max-width:650px){section{grid-template-columns:repeat(2,1fr)}nav{gap:3px}.target strong{flex-basis:100%}table,tbody,tr{display:block}thead{position:absolute;clip-path:inset(100%);width:1px;height:1px;overflow:hidden}tr+tr{border-top:3px solid #e9f1f2}td{display:flex;align-items:baseline;justify-content:space-between;white-space:normal;gap:12px;padding:6px 12px;border:0;overflow-wrap:anywhere;text-align:right}td:before{content:attr(data-label);color:#476071;text-align:left;font-size:13px;min-width:31%}td:first-child{font-weight:650;background:#e9f1f2}td span{min-width:0}} </style>
<nav><a href="${url}/dashboard">Back to dashboard</a>${[1, 7, 30, 90].map((n) => `<a href="/dashboard/brief?days=${n}" ${n === days ? 'aria-current="page"' : ''}>${n}d</a>`).join('')}</nav>
<h1>Daily sales brief</h1><a href="#team">Team</a> · <a href="#results">Results</a>${owner ? '<span> · <a href="#payments">Collections</a></span>' : ''}<p>${stamp(b?.as_of || Date.now())} IST · Refresh for latest figures</p>
<section>${[
    ['Open deals', d.open],
    ['Due now', d.due],
    ['Unassigned', d.unassigned],
    ['No follow-up date', d.unscheduled],
  ]
    .map(
      ([k, v], i) =>
        `<article class="${i && v ? 'warn' : ''}">${k}<b>${escape(v)}</b></article>`
    )
    .join('')}</section>
${
  ready
    ? `<h2>Needs attention · ${b.risk_count}</h2>${
        b.risks.length
          ? table(
              ['Customer / deal', 'Owner', 'Issue', 'Due · IST'],
              b.risks.map((r) => [
                (r.customer ? r.customer + ' · ' : '') + r.title,
                r.assignee || 'Unassigned',
                r.reason + (r.opted_out ? ' · do not call' : ''),
                stamp(r.follow_up_at),
              ])
            )
          : '<p>No overdue, unassigned or long-unscheduled deals.</p>'
      }
${b.risk_count > 10 ? '<p>Showing the first 10. Back to dashboard for the full queue.</p>' : ''}
<h2 id="team">Today · actual / target</h2><p>Completed follow-ups and INR value of deals won since midnight IST.</p>
${
  reps.length
    ? table(
        ['Employee', 'Follow-ups', 'Won value', 'Due now'],
        reps.map((r) => [
          r.name,
          goal(r.today_done, r.daily_followups),
          goal(r.today_inr, r.daily_won_inr, money),
          r.due,
        ])
      )
    : '<p>No active sales employees.</p>'
}
${owner && reps.length ? targets(reps, days) : ''}`
    : '<p class="warn">Detailed report unavailable. Check migration 065 and permissions.</p>'
}
<h2 id="results">Last ${days} days · rolling</h2>
${table(['AgentsOS calls', 'Won', 'Lost', 'Win rate'], [[d.calls, d.won, d.lost, pct(d.won, d.won + d.lost)]])}
<p>Win rate uses closed deals. Calls are team-wide. CRM won values exclude non-INR deals and do not represent payments.</p>
${
  reps.length
    ? table(
        [
          'Rank by won value',
          'Employee',
          'Won ₹',
          'Won',
          'Lost',
          'Win rate',
          'Follow-ups',
        ],
        reps.map((r, i) => [
          i + 1,
          r.name,
          money(r.won_inr),
          r.won,
          r.lost,
          pct(r.won, r.won + r.lost),
          r.done,
        ])
      )
    : ''
}
${
  ready && b.losses.length
    ? '<h2>Lost deals · top 10 reasons and competitors</h2>' +
      table(
        ['Reason', 'Competitor', 'Deals'],
        b.losses.map((l) => [l.reason, l.competitor, l.total])
      )
    : ''
}
${owner ? discounts(quotes, url) : ''}
${owner ? '<h2 id="payments">ERPNext · orders and collections</h2>' + finance(erp, days) : ''}
<h2>Recent activity</h2>${table(
    ['Time · IST', 'Team member', 'Action'],
    d.activity.map((e) => [
      stamp(e.created_at),
      e.actor_name,
      e.kind.replaceAll('_', ' '),
    ])
  )}
</html>`;
}
