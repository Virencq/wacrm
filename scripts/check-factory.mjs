async function check(label, probe) {
  try {
    if (!(await probe())) throw Error('unexpected response');
    console.log('PASS', label);
  } catch (error) {
    console.error('FAIL', label, error.cause?.code ?? error.message);
    process.exitCode = 1;
  }
}
async function probe(url, accept) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  await response.body?.cancel();
  if (!accept(response))
    throw Error('HTTP ' + response.status + ' did not match expected route');
  return true;
}
function login(origin) {
  return probe(
    origin + '/dashboard',
    (r) =>
      [302, 303, 307, 308].includes(r.status) &&
      r.headers.has('location') &&
      new URL(r.headers.get('location'), origin).origin === origin &&
      new URL(r.headers.get('location'), origin).pathname === '/login'
  );
}
await check('Sales 3000 redirects to login', () =>
  login('http://127.0.0.1:3000')
);
await check('Report redirects anonymous users to login', () =>
  probe(
    'http://127.0.0.1:3000/dashboard/brief',
    (r) =>
      [302, 303, 307, 308].includes(r.status) &&
      new URL(r.headers.get('location'), r.url).pathname === '/login'
  )
);
if (process.argv.includes('--public')) {
  const site = new URL(process.env.NEXT_PUBLIC_SITE_URL);
  if (site.protocol !== 'https:') throw Error('Configure the HTTPS CRM origin');
  await check('CRM HTTPS redirects to login', () => login(site.origin));
}
