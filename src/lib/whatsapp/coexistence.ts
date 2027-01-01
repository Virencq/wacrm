export const COEXISTENCE_GRAPH_VERSION = 'v27.0'

export async function exchangeSignupCode(code: string): Promise<string> {
  const appId = process.env.META_APP_ID
  const secret = process.env.META_APP_SECRET
  if (!appId || !secret || secret.includes(',')) throw new Error('Meta app credentials are not configured')
  const url = new URL(`https://graph.facebook.com/${COEXISTENCE_GRAPH_VERSION}/oauth/access_token`)
  url.searchParams.set('client_id', appId)
  url.searchParams.set('client_secret', secret)
  url.searchParams.set('code', code)
  const response = await fetch(url, { cache: 'no-store' })
  const data = await response.json() as { access_token?: string }
  if (!response.ok || !data.access_token) throw new Error('Meta could not exchange the signup code')
  return data.access_token
}

export async function verifyCoexistence(phoneId: string, token: string): Promise<boolean> {
  if (!/^\d+$/.test(phoneId)) return false
  const response = await fetch(
    `https://graph.facebook.com/${COEXISTENCE_GRAPH_VERSION}/${phoneId}?fields=is_on_biz_app,platform_type`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
  )
  if (!response.ok) return false
  const data = await response.json() as { is_on_biz_app?: boolean; platform_type?: string }
  return data.is_on_biz_app === true && data.platform_type === 'CLOUD_API'
}

export async function requestCoexistenceSync(
  phoneId: string, token: string, type: 'smb_app_state_sync' | 'history',
): Promise<string> {
  if (!/^\d+$/.test(phoneId)) throw new Error('Invalid phone ID')
  const response = await fetch(
    `https://graph.facebook.com/${COEXISTENCE_GRAPH_VERSION}/${phoneId}/smb_app_data`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: type }) },
  )
  const data = await response.json() as { request_id?: string }
  if (!response.ok || !data.request_id) throw new Error('Meta did not accept the sync request')
  return data.request_id
}
