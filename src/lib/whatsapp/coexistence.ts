import { isNumericMetaId } from './waba-pairing'
import { parseAppSecrets } from './webhook-signature'

export const COEXISTENCE_EVENT = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
export const COEXISTENCE_FIELDS = new Set(['history', 'smb_app_state_sync', 'smb_message_echoes', 'account_update'])
const REQUIRED_SCOPES = ['whatsapp_business_management', 'whatsapp_business_messaging']

export function coexistenceSettings() {
  const appId = process.env.META_APP_ID || ''
  const configId = process.env.META_COEXISTENCE_CONFIG_ID || ''
  const appSecret = process.env.META_COEXISTENCE_APP_SECRET || ''
  const verifyToken = process.env.META_COEXISTENCE_VERIFY_TOKEN || ''
  const version = process.env.META_COEXISTENCE_GRAPH_VERSION || 'v27.0'
  if (process.env.META_COEXISTENCE_ENABLED !== 'true' || !isNumericMetaId(appId) ||
      !isNumericMetaId(configId) || !appSecret || !verifyToken ||
      !parseAppSecrets(process.env.META_APP_SECRET).includes(appSecret) ||
      !/^v\d{1,2}\.0$/.test(version)) return null
  return { appId, configId, appSecret, verifyToken, version }
}

export type CoexistenceSettings = NonNullable<ReturnType<typeof coexistenceSettings>>
export type SignupAssets = { wabaId: string; phoneNumberId: string }

export function signupAssets(input: unknown): SignupAssets | null {
  if (typeof input !== 'object' || input === null) return null
  const value = input as { type?: unknown; event?: unknown; data?: { waba_id?: unknown; phone_number_id?: unknown } }
  if (value.type !== 'WA_EMBEDDED_SIGNUP' || value.event !== COEXISTENCE_EVENT ||
      !isNumericMetaId(value.data?.waba_id) || !isNumericMetaId(value.data?.phone_number_id)) return null
  return { wabaId: value.data!.waba_id as string, phoneNumberId: value.data!.phone_number_id as string }
}

export class CoexistenceError extends Error {
  constructor(readonly step: string, readonly code?: number, readonly trace?: string) {
    super(`Meta coexistence: ${step} failed${code ? ` (code ${code})` : ''}`)
  }
}

async function graph<T>(settings: CoexistenceSettings, path: string, step: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`https://graph.facebook.com/${settings.version}/${path}`, {
      ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    })
  } catch { throw new CoexistenceError(step) }
  const body = await response.json().catch(() => null)
  if (!response.ok || !body || body.error) {
    const error = body?.error
    throw new CoexistenceError(step, typeof error?.code === 'number' ? error.code : undefined,
      typeof error?.fbtrace_id === 'string' ? error.fbtrace_id.slice(0, 128) : undefined)
  }
  return body as T
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

export async function exchangeSignupCode(settings: CoexistenceSettings, code: string, assets: SignupAssets) {
  const params = new URLSearchParams({ client_id: settings.appId, client_secret: settings.appSecret, code })
  const token = await graph<{ access_token?: string }>(settings, `oauth/access_token?${params}`, 'exchange_code')
  if (!token.access_token) throw new CoexistenceError('exchange_code')
  const accessToken = token.access_token
  const debug = await graph<{ data?: { app_id?: string; is_valid?: boolean; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
    settings, `debug_token?${new URLSearchParams({ input_token: accessToken })}`, 'verify_token',
    { headers: bearer(`${settings.appId}|${settings.appSecret}`) },
  )
  if (!debug.data?.is_valid || debug.data.app_id !== settings.appId ||
      !REQUIRED_SCOPES.every(s => debug.data?.scopes?.includes(s))) throw new CoexistenceError('verify_token')
  // A granted asset restriction, if supplied by Meta, must cover this WABA.
  for (const scope of debug.data.granular_scopes ?? []) {
    if (REQUIRED_SCOPES.includes(scope.scope) && scope.target_ids?.length && !scope.target_ids.includes(assets.wabaId)) {
      throw new CoexistenceError('verify_waba_grant')
    }
  }
  const numbers = await graph<{ data?: { id: string }[] }>(settings,
    `${assets.wabaId}/phone_numbers?fields=id&limit=100`, 'verify_waba_phone', { headers: bearer(accessToken) })
  if (!numbers.data?.some(n => n.id === assets.phoneNumberId)) throw new CoexistenceError('verify_waba_phone')
  const phone = await verifyCoexistencePhone(settings, assets.phoneNumberId, accessToken)
  return { accessToken, displayPhone: phone.display_phone_number || null }
}

export async function verifyCoexistencePhone(settings: CoexistenceSettings, phoneId: string, token: string) {
  const phone = await graph<{ id?: string; is_on_biz_app?: boolean; platform_type?: string; display_phone_number?: string }>(
    settings, `${phoneId}?fields=id,is_on_biz_app,platform_type,display_phone_number`, 'verify_coexistence', { headers: bearer(token) })
  if (phone.id !== phoneId || phone.is_on_biz_app !== true || phone.platform_type !== 'CLOUD_API') throw new CoexistenceError('verify_coexistence')
  return phone
}

export async function subscribeCoexistence(settings: CoexistenceSettings, wabaId: string, token: string) {
  const result = await graph<{ success?: boolean }>(settings, `${wabaId}/subscribed_apps`, 'subscribe_waba', { method: 'POST', headers: bearer(token) })
  if (result.success !== true) throw new CoexistenceError('subscribe_waba')
}

export async function requestCoexistenceSync(settings: CoexistenceSettings, phoneId: string, token: string, syncType: 'history' | 'smb_app_state_sync') {
  const result = await graph<{ request_id?: string }>(settings, `${phoneId}/smb_app_data`, `sync_${syncType}`, {
    method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: syncType }),
  })
  if (!result.request_id) throw new CoexistenceError(`sync_${syncType}`)
  return result.request_id
}
