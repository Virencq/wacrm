import { createRemoteJWKSet, jwtVerify } from 'jose';
export const host = 'admin-crm.neway.asia';
export function accessGate(env = process.env, key) {
  const team = env.WACRM_ACCESS_TEAM;
  const audience = env.WACRM_ACCESS_AUD;
  if (!team && !audience) return null;
  if (!/^[a-z0-9-]+$/.test(team || '') || !audience?.trim())
    throw Error('Configure WACRM_ACCESS_TEAM and WACRM_ACCESS_AUD together');
  const issuer = 'https://' + team + '.cloudflareaccess.com';
  const keys =
    key ?? createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'));
  return async (token) => {
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'email', 'sub'],
      });
      return typeof payload.email === 'string'
        ? payload.email.toLowerCase()
        : null;
    } catch {
      return null;
    }
  };
}

// Only verified Access identities reach this endpoint. Count before awaiting
// Supabase so concurrent requests cannot exceed the same account's budget.
const attempts = new Map();
const interval = 15 * 60 * 1000;
export async function login(req, res, db, email) {
  if (req.method === 'POST') {
    if (
      req.headers.origin !== 'https://' + host ||
      req.headers['content-type'] !== 'application/x-www-form-urlencoded'
    )
      return res.writeHead(403).end();
    if (req.url === '/logout') {
      await db.auth.signOut({ scope: 'local' });
      return res.writeHead(303, { Location: '/cdn-cgi/access/logout' }).end();
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) return res.writeHead(413).end();
    }
    const password = new URLSearchParams(body).get('password');
    if (password) {
      const now = Date.now();
      for (const [id, bucket] of attempts)
        if (bucket.until <= now) attempts.delete(id);
      const bucket = attempts.get(email) ?? { count: 0, until: now + interval };
      if (bucket.count >= 5) {
        return res
          .writeHead(429, {
            'Retry-After': String(Math.ceil((bucket.until - now) / 1000)),
          })
          .end('Too many attempts. Try again later.');
      }
      bucket.count++;
      attempts.set(email, bucket);
      const { error } = await db.auth.signInWithPassword({ email, password });
      if (!error) attempts.delete(email);
      if (!error) return res.writeHead(303, { Location: '/' }).end();
    }
  }
  res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>WACRM monitoring</title><style>body{font:17px system-ui;margin:12vh auto;padding:1rem;max-width:25rem;color:#193449}input,button{display:block;font:inherit;margin:1rem 0;padding:.7rem}button{background:#00685c;color:white;border:0}</style><h1>Sales monitoring</h1><p>Use the WACRM password for your verified Cloudflare email.</p>${req.method === 'POST' ? '<p>Sign-in failed.</p>' : ''}<form method="post" action="/login"><label>Password<input type="password" name="password" autocomplete="current-password" required></label><button>Sign in</button></form>`
  );
}
