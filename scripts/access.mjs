import { createRemoteJWKSet, jwtVerify } from 'jose';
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
