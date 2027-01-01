import { afterEach, describe, expect, it, vi } from 'vitest'
import { exchangeSignupCode, requestCoexistenceSync, verifyCoexistence } from './coexistence'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('Business App coexistence', () => {
  it('requires both Business App and Cloud API confirmation', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ is_on_biz_app: true, platform_type: 'CLOUD_API' }))
      .mockResolvedValueOnce(Response.json({ is_on_biz_app: false, platform_type: 'CLOUD_API' }))
    vi.stubGlobal('fetch', fetcher)
    expect(await verifyCoexistence('123', 'token')).toBe(true)
    expect(await verifyCoexistence('123', 'token')).toBe(false)
    expect(await verifyCoexistence('../bad', 'token')).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('exchanges codes server-side and rejects missing credentials', async () => {
    vi.stubEnv('META_APP_ID', '123')
    vi.stubEnv('META_APP_SECRET', 'secret')
    const fetcher = vi.fn().mockResolvedValue(Response.json({ access_token: 'business-token' }))
    vi.stubGlobal('fetch', fetcher)
    expect(await exchangeSignupCode('code')).toBe('business-token')
    expect(String(fetcher.mock.calls[0][0])).toContain('/oauth/access_token')
    vi.stubEnv('META_APP_SECRET', '')
    await expect(exchangeSignupCode('code')).rejects.toThrow()
  })
  it('requests sync without registering the number', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ request_id: 'req' }))
    vi.stubGlobal('fetch', fetcher)
    expect(await requestCoexistenceSync('123', 'token', 'history')).toBe('req')
    expect(String(fetcher.mock.calls[0][0])).toContain('/123/smb_app_data')
    expect(JSON.parse(fetcher.mock.calls[0][1].body).sync_type).toBe('history')
  })
})
