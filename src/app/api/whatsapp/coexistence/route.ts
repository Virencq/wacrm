import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { coexistenceSettings, signupAssets, exchangeSignupCode, subscribeCoexistence, verifyCoexistencePhone, requestCoexistenceSync, CoexistenceError } from '@/lib/whatsapp/coexistence'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
const sessionPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const settings = coexistenceSettings()
    if (!settings) return reply({ enabled: false })
    const { data, error } = await admin().from('whatsapp_config')
      .select('id,coexistence,status,phone_number_id,waba_id,connected_at,coexistence_contacts_at,coexistence_history_at,coexistence_contacts_request_id,coexistence_history_request_id,coexistence_history_progress,coexistence_history_declined')
      .eq('account_id', accountId).maybeSingle()
    if (error) return reply({ error: 'Coexistence database migration required.' }, 503)
    return reply({ enabled: true, appId: settings.appId, configId: settings.configId, version: settings.version, config: data })
  } catch (err) { return toErrorResponse(err) }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const settings = coexistenceSettings()
    if (!settings) return reply({ error: 'Coexistence is disabled or not configured.' }, 503)
    const limit = checkRateLimit(`coexistence:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)
    // Reject cross-origin cookie-authenticated writes. Reverse proxies must
    // preserve the public Host (Next.js existing deployment convention).
    if (request.headers.get('origin') !== new URL(request.url).origin) return reply({ error: 'Invalid origin.' }, 403)
    const raw = await readCappedBody(request, 32_768)
    if (!raw) return reply({ error: 'Invalid request.' }, 400)
    let body
    try { body = JSON.parse(raw) } catch { return reply({ error: 'Invalid JSON.' }, 400) }
    if (!body || typeof body !== 'object') return reply({ error: 'Invalid request.' }, 400)
    const db = admin()
    const { data: existing, error: configError } = await db.from('whatsapp_config').select('*').eq('account_id', accountId).maybeSingle()
    if (configError) return reply({ error: 'Configuration unavailable.' }, 503)
    if (body.action === 'test' || body.action === 'sync') {
      if (!existing?.coexistence || existing.status !== 'connected') return reply({ error: 'No active coexistence connection.' }, 409)
      const token = decrypt(existing.access_token)
      if (body.action === 'test') {
        await verifyCoexistencePhone(settings, existing.phone_number_id, token)
        return reply({ verified: true })
      }
      if (body.consent !== true || !['history', 'smb_app_state_sync'].includes(body.syncType)) return reply({ error: 'Explicit synchronization consent required.' }, 400)
      if (Date.now() - Date.parse(existing.coexistence_signup_started_at ?? existing.connected_at) >= 24 * 3600_000 || !existing.connected_at) return reply({ error: 'The 24-hour sync request window has expired.' }, 409)
      const history = body.syncType === 'history'
      const at = history ? 'coexistence_history_at' : 'coexistence_contacts_at'
      const id = history ? 'coexistence_history_request_id' : 'coexistence_contacts_request_id'
      // Claim before the one-shot Meta request. An ambiguous timeout isn't
      // retried automatically (the upstream request may already have worked).
      const claim = await db.from('whatsapp_config').update({ [at]: new Date().toISOString() }).eq('id', existing.id).eq('account_id', accountId).is(at, null).select('id')
      if (claim.error || !claim.data?.length) return reply({ error: 'Sync already requested or unavailable; do not retry automatically.' }, 409)
      const requestId = await requestCoexistenceSync(settings, existing.phone_number_id, token, body.syncType)
      const saved = await db.from('whatsapp_config').update({ [id]: requestId }).eq('id', existing.id).eq('account_id', accountId)
      if (saved.error) return reply({ error: 'Meta accepted sync, but storing the request ID failed. Do not retry.', requestId }, 503)
      return reply({ requested: true, requestId })
    }
    // Never overwrite a working (or disconnected) stored config. A clean
    // tenant can be used for the demo without touching the user's number.
    if (existing) return reply({ error: 'Existing WhatsApp configuration preserved. Use a separate test account.' }, 409)
    if (body.action === 'start') {
      await db.from('whatsapp_coexistence_sessions').delete().eq('account_id', accountId).lt('expires_at', new Date().toISOString())
      const { data, error } = await db.from('whatsapp_coexistence_sessions').insert({ account_id: accountId, user_id: userId }).select('id').single()
      if (error || !data) return reply({ error: 'Cannot start signup. Apply the coexistence migration.' }, 503)
      return reply({ sessionId: data.id })
    }
    if (typeof body.sessionId !== 'string' || !sessionPattern.test(body.sessionId)) return reply({ error: 'Invalid session.' }, 400)
    const scoped = () => db.from('whatsapp_coexistence_sessions').select('*').eq('id', body.sessionId).eq('account_id', accountId).eq('user_id', userId).gt('expires_at', new Date().toISOString()).maybeSingle()
    if (body.action === 'discard') {
      const { error } = await db.from('whatsapp_coexistence_sessions').delete().eq('id', body.sessionId).eq('account_id', accountId).eq('user_id', userId).in('status', ['started','verified'])
      return error ? reply({ error: 'Discard failed.' }, 503) : reply({ discarded: true })
    }
    const { data: session, error: sessionError } = await scoped()
    if (sessionError || !session) return reply({ error: 'Signup session expired or unavailable.' }, 409)
    if (body.action === 'finish') {
      const assets = signupAssets(body.event)
      if (!assets || typeof body.code !== 'string' || !body.code || body.code.length > 8192) return reply({ error: 'Meta did not return a completed coexistence event and authorization code.' }, 400)
      const claim = await db.from('whatsapp_coexistence_sessions').update({ status: 'exchanging' }).eq('id', session.id).eq('account_id', accountId).eq('user_id', userId).eq('status','started').select('id')
      if (claim.error || !claim.data?.length) return reply({ error: 'Signup already processed.' }, 409)
      const candidate = await exchangeSignupCode(settings, body.code, assets)
      const collision = await db.from('whatsapp_config').select('id').eq('phone_number_id', assets.phoneNumberId).maybeSingle()
      if (collision.error || collision.data) return reply({ error: 'Phone is already configured or unavailable.' }, 409)
      const update = await db.from('whatsapp_coexistence_sessions').update({ status: 'verified', phone_number_id: assets.phoneNumberId, waba_id: assets.wabaId, display_phone: candidate.displayPhone, encrypted_token: encrypt(candidate.accessToken) }).eq('id', session.id).eq('account_id', accountId).eq('user_id', userId).eq('status','exchanging').select('id')
      if (update.error || !update.data?.length) return reply({ error: 'Could not store verified signup.' }, 503)
      return reply({ verified: true, displayPhone: candidate.displayPhone, ...assets })
    }
    if (body.action === 'activate') {
      if (session.status !== 'verified' || !session.encrypted_token || !session.waba_id || !session.phone_number_id) return reply({ error: 'Verify first.' }, 409)
      const collision = await db.from('whatsapp_config').select('id').eq('phone_number_id', session.phone_number_id).maybeSingle()
      if (collision.error || collision.data) return reply({ error: 'Phone is already configured or unavailable.' }, 409)
      const claim = await db.from('whatsapp_coexistence_sessions').update({ status: 'activating' }).eq('id', session.id).eq('account_id', accountId).eq('user_id', userId).eq('status','verified').select('id')
      if (claim.error || !claim.data?.length) return reply({ error: 'Activation already in progress.' }, 409)
      try {
        const token = decrypt(session.encrypted_token)
        await verifyCoexistencePhone(settings, session.phone_number_id, token)
        await subscribeCoexistence(settings, session.waba_id, token)
        const result = await db.rpc('activate_whatsapp_coexistence', { p_session_id: session.id, p_account_id: accountId, p_user_id: userId, p_verify_token: encrypt(settings.verifyToken) })
        if (result.error) throw new CoexistenceError('save_config')
        return reply({ connected: true })
      } catch (err) {
        await db.from('whatsapp_coexistence_sessions').update({ status: 'verified' }).eq('id', session.id).eq('account_id', accountId).eq('status','activating')
        throw err
      }
    }
    return reply({ error: 'Unknown action.' }, 400)
  } catch (err) {
    if (err instanceof CoexistenceError) return reply({ error: err.message, step: err.step, code: err.code, trace: err.trace }, 502)
    return toErrorResponse(err)
  }
}
