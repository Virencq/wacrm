import { afterEach, describe, expect, it, vi } from 'vitest'
import { coexistenceSettings, exchangeSignupCode, signupAssets, subscribeCoexistence, requestCoexistenceSync, COEXISTENCE_EVENT } from './coexistence'

const settings = { appId: '11', configId: '22', appSecret: 'test-meta-app-secret', verifyToken: 'verify', version: 'v27.0' }
const assets = { wabaId: '33', phoneNumberId: '44' }
const ok = (value: unknown) => Response.json(value)
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('direct coexistence signup', () => {
  it('is off by default and requires the precise webhook app secret', () => {
    expect(coexistenceSettings()).toBeNull()
    for (const [k,v] of Object.entries({ META_COEXISTENCE_ENABLED:'true', META_APP_ID:'11', META_COEXISTENCE_CONFIG_ID:'22', META_COEXISTENCE_APP_SECRET:'different-secret', META_COEXISTENCE_VERIFY_TOKEN:'verify' })) vi.stubEnv(k,v)
    expect(coexistenceSettings()).toBeNull()
    vi.stubEnv('META_COEXISTENCE_APP_SECRET', settings.appSecret)
    expect(coexistenceSettings()).toEqual(settings)
  })
  it('accepts only a completed coexistence event with numeric assets', () => {
    const event = { type: 'WA_EMBEDDED_SIGNUP', event: COEXISTENCE_EVENT, data: { waba_id:'33', phone_number_id:'44' } }
    expect(signupAssets(event)).toEqual(assets)
    expect(signupAssets({...event,event:'FINISH'})).toBeNull()
    expect(signupAssets({...event,data:{waba_id:'https://foo',phone_number_id:'44'}})).toBeNull()
  })
  function mockedGraph(overrides: { validity?: boolean; appId?: string; scopes?: string[]; phoneId?: string; coexistence?: boolean } = {}) {
    const mock = vi.fn(async (url: string | URL | Request) => {
      const parsed = new URL(String(url)); expect(parsed.origin).toBe('https://graph.facebook.com')
      if (parsed.pathname.endsWith('/oauth/access_token')) return ok({access_token:'mock-token'})
      if (parsed.pathname.endsWith('/debug_token')) return ok({ data:{ is_valid:overrides.validity ?? true,app_id:overrides.appId ?? '11',scopes:overrides.scopes ?? ['whatsapp_business_management','whatsapp_business_messaging'] } })
      if (parsed.pathname.endsWith('/33/phone_numbers')) return ok({data:[{id:overrides.phoneId ?? '44'}]})
      if (parsed.pathname.endsWith('/44')) return ok({id:'44',is_on_biz_app:overrides.coexistence ?? true,platform_type:'CLOUD_API',display_phone_number:'+910000000001'})
      throw new Error('Unexpected Meta call')
    }); vi.stubGlobal('fetch',mock); return mock
  }
  it('checks authorization, membership, and coexistence before returning the credential; never registers', async () => {
    const mock = mockedGraph()
    expect(await exchangeSignupCode(settings,'mock-code',assets)).toEqual({accessToken:'mock-token', displayPhone:'+910000000001'})
    expect(mock).toHaveBeenCalledTimes(4)
    expect(mock.mock.calls.every(([url]) => !String(url).includes('/register'))).toBe(true)
  })
  it.each([{validity:false},{appId:'99'},{scopes:['whatsapp_business_management']},{phoneId:'99'},{coexistence:false}])('fails closed if verification fails: %o', async (overrides) => {
    mockedGraph(overrides); await expect(exchangeSignupCode(settings,'mock-code',assets)).rejects.toThrow()
  })
  it('requires upstream subscription success and actual sync request ID', async () => {
    const mock = vi.fn().mockResolvedValueOnce(ok({success:true})).mockResolvedValueOnce(ok({request_id:'sync-id'})).mockResolvedValueOnce(ok({})); vi.stubGlobal('fetch',mock)
    await subscribeCoexistence(settings,'33','token')
    expect(await requestCoexistenceSync(settings,'44','token','history')).toBe('sync-id')
    expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ messaging_product:'whatsapp',sync_type:'history' })
    await expect(requestCoexistenceSync(settings,'44','token','history')).rejects.toThrow('sync_history')
  })
})
