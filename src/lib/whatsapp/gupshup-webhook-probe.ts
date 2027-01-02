import { timingSafeEqual } from 'node:crypto'

/**
 * Reversible, isolated Gupshup connection probe. This is deliberately not
 * the live messaging provider: no customer events are acknowledged as
 * delivered, no credentials are sent to Meta, and no database is touched.
 */
export interface GupshupProbeConfig {
  appId: string
  wabaId: string
  secret: string
}

export const GUPSHUP_WEBHOOK_HEADER = 'x-wacrm-gupshup-secret'
export const GUPSHUP_PROBE_MAX_BYTES = 64 * 1024

export function loadGupshupProbeConfig(env: NodeJS.ProcessEnv): GupshupProbeConfig | null {
  if (env.GUPSHUP_WEBHOOK_MODE !== 'probe') return null
  const appId = env.GUPSHUP_APP_ID?.trim() ?? ''
  const wabaId = env.GUPSHUP_WABA_ID?.trim() ?? ''
  const secret = env.GUPSHUP_WEBHOOK_SECRET ?? ''
  // Do not open the probe with a placeholder, missing identifier, or weak secret.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(appId)
    || !/^\d{5,30}$/.test(wabaId) || !/^[0-9a-f]{64}$/i.test(secret)) return null
  return { appId, wabaId, secret }
}

export function gupshupSecretMatches(expected: string, supplied: string | null): boolean {
  if (!supplied) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(supplied)
  return a.length === b.length && timingSafeEqual(a, b)
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

/** Only accept the documented V3 connectivity envelope for the selected app/WABA.
 * Reject mixed envelopes, including a ping accompanied by customer messages.
 */
export function isGupshupConnectivityCheck(body: unknown, config: GupshupProbeConfig): boolean {
  const envelope = record(body)
  if (!envelope || envelope.gs_app_id !== config.appId
    || envelope.object !== 'whatsapp_business_account'
    || !Array.isArray(envelope.entry) || envelope.entry.length !== 1) return false
  const entry = record(envelope.entry[0])
  if (!entry || entry.id !== config.wabaId
    || !Array.isArray(entry.changes) || entry.changes.length !== 1) return false
  const change = record(entry.changes[0])
  const value = record(change?.value)
  return change?.field === 'platform-event' && value?.type === 'connectivity-check'
    && value.initiator === 'gupshup'
    && Object.keys(value).every(key => key === 'type' || key === 'initiator')
}

/**
 * No request or response body containing customer details is logged.
 * A non-probe event receives 503 so the provider can retry, not a false
 * success. Probe mode is for connectivity validation only, not live traffic.
 */
export function classifyGupshupProbeRequest(
  body: unknown,
  config: GupshupProbeConfig,
  suppliedSecret: string | null,
): number {
  if (!gupshupSecretMatches(config.secret, suppliedSecret)) return 401
  if (isGupshupConnectivityCheck(body, config)) return 200
  return 503
}
