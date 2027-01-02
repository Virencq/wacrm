import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const appId = 'eaaabbbb-cccc-dddd-eeee-123456789abc'
const wabaId = '12345678900000'
const secret = 'ab'.repeat(32)
const ping = {
  gs_app_id: appId,
  object: 'whatsapp_business_account',
  entry: [{ id: wabaId, changes: [{
    field: 'platform-event', value: { type: 'connectivity-check', initiator: 'gupshup' },
  }] }],
}
const post = (payload: unknown, key: string | null = secret) => POST(
  new Request('https://example.test/api/whatsapp/gupshup/webhook', {
    method: 'POST',
    headers: key === null ? {} : { 'x-wacrm-gupshup-secret': key },
    body: JSON.stringify(payload),
  }),
)
describe('isolated Gupshup connectivity preview', () => {
  beforeEach(() => {
    vi.stubEnv('GUPSHUP_WEBHOOK_MODE', 'probe')
    vi.stubEnv('GUPSHUP_APP_ID', appId)
    vi.stubEnv('GUPSHUP_WABA_ID', wabaId)
    vi.stubEnv('GUPSHUP_WEBHOOK_SECRET', secret)
  })
  afterEach(() => vi.unstubAllEnvs())
  it('defaults off and rolls back without database or Meta calls', async () => {
    vi.stubEnv('GUPSHUP_WEBHOOK_MODE', 'off')
    expect((await GET()).status).toBe(404)
    expect((await post(ping)).status).toBe(404)
  })
  it('fails closed on missing or weak setup', async () => {
    vi.stubEnv('GUPSHUP_WEBHOOK_SECRET', 'short')
    expect((await GET()).status).toBe(404)
    expect((await post(ping)).status).toBe(404)
  })
  it('allows GET reachability and exact authenticated V3 ping with empty response', async () => {
    expect((await GET()).status).toBe(200)
    const result = await post(ping)
    expect(result.status).toBe(200)
    expect(await result.text()).toBe('')
    expect(result.headers.get('cache-control')).toBe('no-store')
  })
  it('rejects missing and wrong secret', async () => {
    expect((await post(ping, null)).status).toBe(401)
    expect((await post(ping, 'cd'.repeat(32))).status).toBe(401)
  })
  it('rejects foreign app and WABA', async () => {
    expect((await post({ ...ping, gs_app_id: 'another-app' })).status).toBe(503)
    expect((await post({ ...ping, entry: [{ ...ping.entry[0], id: '999999' }] })).status).toBe(503)
  })
  it('does not acknowledge customer traffic even in mixed batches', async () => {
    const message = { field: 'messages', value: { messages: [{ id: 'customer' }] } }
    expect((await post({ ...ping, entry: [{ id: wabaId, changes: [message] }] })).status).toBe(503)
    expect((await post({ ...ping, entry: [{ id: wabaId, changes: [...ping.entry[0].changes, message] }] })).status).toBe(503)
  })
  it('rejects malformed JSON and oversized body', async () => {
    const headers = { 'x-wacrm-gupshup-secret': secret }
    const request = (body: string) => new Request('https://example.test', { method: 'POST', headers, body })
    expect((await POST(request('{'))).status).toBe(400)
    expect((await POST(request('x'.repeat(65537)))).status).toBe(413)
  })
})
