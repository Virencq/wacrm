'use client'

import { useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

type Config = { coexistence: boolean; status: string; phone_number_id: string; waba_id: string; coexistence_contacts_at?: string; coexistence_history_at?: string; coexistence_history_progress?: number; coexistence_history_declined?: boolean; coexistence_history_request_id?: string; coexistence_contacts_request_id?: string }
type Settings = { enabled: boolean; appId: string; configId: string; version: string; config?: Config }
type MetaSdk = { init: (args: object) => void; login: (cb: (response: { authResponse?: { code?: string } }) => void, args: object) => void }
const sdk = () => (window as unknown as { FB?: MetaSdk }).FB
const endpoint = '/api/whatsapp/coexistence'
async function action(body: object) {
  const result = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await result.json()
  if (!result.ok) throw new Error(`${data.error || 'Request failed.'}${data.trace ? ` Trace: ${data.trace}` : ''}`)
  return data
}

export function WhatsAppCoexistence({ onActivated }: { onActivated: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [session, setSession] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [candidate, setCandidate] = useState<{ displayPhone: string; phoneNumberId: string; wabaId: string } | null>(null)
  const pending = useRef<{ code?: string; event?: unknown; sent: boolean } | null>(null)
  const sessionRef = useRef('')
  const load = async () => {
    const response = await fetch(endpoint, { cache: 'no-store' })
    if (response.ok) setSettings(await response.json())
    else setNotice('Coexistence configuration is unavailable. Check migration and server settings.')
  }
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (!settings?.enabled || !ready || !sdk()) return
    sdk()!.init({ appId: settings.appId, version: settings.version, xfbml: false, cookie: false })
  }, [settings, ready])
  useEffect(() => {
    function finish() {
      const state = pending.current
      if (!state || !state.code || !state.event || state.sent || !sessionRef.current) return
      state.sent = true
      void action({ action: 'finish', sessionId: sessionRef.current, code: state.code, event: state.event }).then(data => {
        setCandidate(data); setNotice('Meta verified the phone and WABA. Review the number before connecting.')
      }).catch(err => setNotice(err.message)).finally(() => { pending.current = null; setBusy(false) })
    }
    function onMessage(event: MessageEvent) {
      if (!['https://www.facebook.com', 'https://web.facebook.com'].includes(event.origin) || !pending.current) return
      let data
      try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return
      if (data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') { pending.current.event = data; finish() }
      else if (data.event === 'CANCEL' || data.event === 'ERROR' || data.event === 'FINISH') {
        pending.current = null; setBusy(false); setNotice('Coexistence was not completed. Check the Meta window and eligibility. No existing configuration was changed.')
      }
    }
    window.addEventListener('message', onMessage)
    // The SDK callback and session event can arrive in either order.
    function onCode() { finish() }
    window.addEventListener('wacrm-coexistence-code', onCode)
    return () => { window.removeEventListener('message', onMessage); window.removeEventListener('wacrm-coexistence-code', onCode) }
  }, [])
  async function prepare() {
    setBusy(true); setNotice('')
    try { const data = await action({ action: 'start' }); sessionRef.current = data.sessionId; setSession(data.sessionId) }
    catch (err) { setNotice((err as Error).message) }
    finally { setBusy(false) }
  }
  function launch() {
    if (!settings || !sdk() || !session) return
    setBusy(true); setNotice('Follow the steps in Meta and on your WhatsApp Business phone.'); pending.current = { sent: false }
    sdk()!.login(response => {
      if (!pending.current) return
      if (!response.authResponse?.code) { pending.current = null; setBusy(false); setNotice('No authorization code returned. No local configuration was changed.'); return }
      pending.current.code = response.authResponse.code
      window.dispatchEvent(new Event('wacrm-coexistence-code'))
    }, { config_id: settings.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } })
  }
  async function perform(body: object, message: string) {
    setBusy(true); setNotice('')
    try { const result = await action(body); setNotice(message + (result.requestId ? ` Request ID: ${result.requestId}` : '')); await load(); if (result.connected) { setCandidate(null); setSession(''); sessionRef.current = ''; onActivated() } if (result.discarded) { setCandidate(null); setSession(''); sessionRef.current = ''; pending.current = null } }
    catch (err) { setNotice((err as Error).message) }
    finally { setBusy(false) }
  }
  if (!settings?.enabled) return notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null
  const current = settings.config
  return <Card>
    <CardHeader><CardTitle>Keep your WhatsApp Business number</CardTitle><CardDescription>Official Meta coexistence. Connect the Business app and Cloud API using your own Meta app. No Gupshup credentials required.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      {!current && <>
        <p className="text-sm text-muted-foreground">Use an active WhatsApp Business app number. Back up chats first. Meta approval is required; linked devices may be disconnected. History and contacts are optional. Do not use a live API-only Plivo number here.</p>
        <Script src="https://connect.facebook.net/en_US/sdk.js" strategy="afterInteractive" onReady={() => setReady(true)} onError={() => setNotice('Meta SDK could not load.')} />
        {!session && <Button onClick={prepare} disabled={busy || !ready}>Prepare Meta signup</Button>}
        {session && !candidate && <Button onClick={launch} disabled={busy || !ready}>Connect existing WhatsApp Business number</Button>}
        {candidate && <div className="space-y-2"><p className="text-sm">Verified: {candidate.displayPhone || candidate.phoneNumberId}<br/>WABA: {candidate.wabaId}</p><Button disabled={busy} onClick={() => perform({ action: 'activate', sessionId: session }, 'Connected locally. Test your phone before sending customer messages.')}>Activate verified connection</Button></div>}
        {session && <Button variant="outline" disabled={busy} onClick={() => perform({ action: 'discard', sessionId: session }, 'Local signup discarded. If Meta completed onboarding on your phone, disconnect via Business Platform settings.')}>Discard local signup</Button>}
        {busy && <Button variant="ghost" onClick={() => { pending.current = null; setBusy(false); setNotice('Stopped waiting. Review the Meta popup before retrying.') }}>Stop waiting</Button>}
      </>}
      {current && !current.coexistence && <p className="text-sm text-muted-foreground">Your existing WhatsApp configuration is protected. Use a separate test tenant for coexistence. It will not replace this connection.</p>}
      {current?.coexistence && <>
        <p className="text-sm">Status: {current.status} · Phone ID: {current.phone_number_id}</p>
        <Button variant="outline" disabled={busy || current.status !== 'connected'} onClick={() => perform({ action: 'test' }, 'Meta confirms this phone is in coexistence mode.')}>Test coexistence connection</Button>
        <p className="text-sm text-muted-foreground">Optional, once within 24 hours of signup: keep your phone open while importing. Consent on your phone is required for history. A sync request is not proof of completion.</p>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || !!current.coexistence_contacts_at || current.status !== 'connected'} onClick={() => perform({ action: 'sync', syncType: 'smb_app_state_sync', consent: true }, 'Contacts sync requested.')}>Import phone contacts</Button><Button variant="outline" disabled={busy || !!current.coexistence_history_at || current.status !== 'connected'} onClick={() => perform({ action: 'sync', syncType: 'history', consent: true }, 'Chat history sync requested.')}>Import chat history</Button></div>
        {current.coexistence_history_declined ? <p className="text-sm">History sharing was declined on the phone.</p> : current.coexistence_history_progress != null && <p className="text-sm">Meta history progress: {current.coexistence_history_progress}%</p>}
        <p className="text-sm text-muted-foreground">To disconnect from Meta, use WhatsApp Business → Settings → Account → Business Platform → Disconnect Account. Never deregister a coexistence number.</p>
      </>}
      {notice && <p className="text-sm" role="status">{notice}</p>}
    </CardContent>
  </Card>
}
