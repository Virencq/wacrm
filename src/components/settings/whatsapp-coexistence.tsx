'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

type LoginResult = { authResponse?: { code?: string } }
type FacebookSdk = {
  init: (options: Record<string, unknown>) => void
  login: (callback: (result: LoginResult) => void, options: Record<string, unknown>) => void
}
type FacebookWindow = Window & { FB?: FacebookSdk }
type SignupSession = { event: string; data?: { waba_id?: string; phone_number_id?: string } }

export function WhatsAppCoexistence({ hasConnection, mode, contactsRequested, historyRequested }: {
  hasConnection: boolean; mode?: string; contactsRequested?: boolean; historyRequested?: boolean
}) {
  const [settings, setSettings] = useState<{ appId: string; configId: string } | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [syncBusy, setSyncBusy] = useState(false)
  const [contacts, setContacts] = useState(!!contactsRequested)
  const [history, setHistory] = useState(!!historyRequested)
  const session = useRef<SignupSession | null>(null)
  const code = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const active = useRef(false)
  const replace = useRef(false)
  useEffect(() => {
    let mounted = true
    fetch('/api/whatsapp/coexistence', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (mounted && data?.configured) setSettings(data) })
      .catch(() => {})
    return () => { mounted = false }
  }, [])
  useEffect(() => {
    if (!settings) return
    const sdkWindow = window as FacebookWindow
    const init = () => {
      sdkWindow.FB?.init({ appId: settings.appId, cookie: true, xfbml: false, version: 'v27.0' })
      setReady(!!sdkWindow.FB)
    }
    let script = document.getElementById('wacrm-facebook-sdk') as HTMLScriptElement | null
    if (sdkWindow.FB) init()
    else {
      if (!script) {
        script = document.createElement('script')
        script.id = 'wacrm-facebook-sdk'
        script.src = 'https://connect.facebook.net/en_US/sdk.js'
        script.async = true
        document.head.appendChild(script)
      }
      script.addEventListener('load', init)
    }
    return () => { script?.removeEventListener('load', init) }
  }, [settings])
  async function finish() {
    if (!active.current || !code.current || !session.current?.data?.waba_id) return
    active.current = false
    if (timer.current) clearTimeout(timer.current)
    try {
      const response = await fetch('/api/whatsapp/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signup_code: code.current, signup_event: session.current.event,
          waba_id: session.current.data.waba_id, phone_number_id: session.current.data.phone_number_id,
          replace_existing: replace.current }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || 'Connection failed')
      toast.success('Business number connected')
      window.location.reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Connection failed')
    } finally {
      code.current = null
      session.current = null
      setBusy(false)
    }
  }
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!active.current || !['https://www.facebook.com', 'https://web.facebook.com'].includes(event.origin)) return
      let data: { type?: string; event?: string; data?: SignupSession['data'] }
      try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return
      if (data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        session.current = { event: data.event, data: data.data }
        void finish()
      } else if (data.event === 'CANCEL' || data.event === 'ERROR' || data.event === 'FINISH') {
        active.current = false
        if (timer.current) clearTimeout(timer.current)
        setBusy(false)
        toast.error('Business App onboarding was not completed.')
      }
    }
    window.addEventListener('message', listener)
    return () => {
      window.removeEventListener('message', listener)
      if (timer.current) clearTimeout(timer.current)
    }
  // The listener uses refs for the current signup session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  function connect() {
    const sdk = (window as FacebookWindow).FB
    if (!sdk || !settings || busy) return
    if (hasConnection && !window.confirm('Connecting another number replaces this workspace’s current WhatsApp connection. Continue?')) return
    replace.current = hasConnection
    session.current = null
    code.current = null
    active.current = true
    setBusy(true)
    timer.current = setTimeout(() => {
      active.current = false
      code.current = null
      session.current = null
      setBusy(false)
      toast.error('Signup timed out. Please try again.')
    }, 10 * 60 * 1000)
    sdk.login(result => {
      if (!active.current) return
      if (!result.authResponse?.code) {
        active.current = false
        if (timer.current) clearTimeout(timer.current)
        setBusy(false)
        return
      }
      code.current = result.authResponse.code
      void finish()
    }, { config_id: settings.configId, response_type: 'code', override_default_response_type: true,
      extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' } })
  }
  async function requestSync(type: 'smb_app_state_sync' | 'history') {
    if (!window.confirm('Request this data from Meta? This can only be requested once.')) return
    setSyncBusy(true)
    try {
      const response = await fetch('/api/whatsapp/coexistence/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Sync request failed')
      if (type === 'history') setHistory(true)
      else setContacts(true)
      toast.success('Sync requested from Meta')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sync request failed')
    } finally { setSyncBusy(false) }
  }
  return <Card>
    <CardHeader><CardTitle>Connect WhatsApp Business App</CardTitle>
      <CardDescription>Use your existing Business App number with WACRM through Meta Coexistence.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      {!settings && <p className="text-sm text-muted-foreground">Configure META_APP_ID, META_APP_SECRET, META_EMBEDDED_SIGNUP_CONFIG_ID and META_WEBHOOK_VERIFY_TOKEN on the server to enable signup.</p>}
      <Button onClick={connect} disabled={!ready || busy}>{busy ? 'Connecting…' : 'Connect existing Business number'}</Button>
      {mode === 'coexistence' && <div className="space-y-2">
        <p className="text-sm">Configure Meta webhook fields before requesting a one-time sync within 24 hours.</p>
        <Button disabled={contacts || syncBusy} onClick={() => void requestSync('smb_app_state_sync')}>{contacts ? 'Contacts requested' : 'Request contacts'}</Button>
        <Button disabled={!contacts || history || syncBusy} onClick={() => void requestSync('history')}>{history ? 'History requested' : 'Request shared history'}</Button>
      </div>}
      <p className="text-xs text-muted-foreground">Meta determines eligibility. Keep the Business App open on your phone during signup.</p>
    </CardContent>
  </Card>
}
