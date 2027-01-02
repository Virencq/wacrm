import { resolveInboundIdentity, hasUsableIdentity, type WaIdentity } from './wa-identity'
import { normalizePhone } from './phone-utils'

type RecordObject = Record<string, unknown>
const obj = (value: unknown): RecordObject => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordObject : {}
const arr = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const str = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined
const phone = (value: unknown) => {
  const raw = str(value)
  return raw && /^\+?[\d\s().-]{6,25}$/.test(raw) ? normalizePhone(raw) : ''
}

export function coexistenceMessages(value: unknown, field: string, activatedAt: string) {
  const data = obj(value)
  const business = phone(obj(data.metadata).display_phone_number)
  const activeMillis = Date.parse(activatedAt)
  const messages: { message: RecordObject; identity: WaIdentity; outbound: boolean; source: 'phone_echo' | 'history' }[] = []
  if (!business || !Number.isFinite(activeMillis)) return messages
  function append(raw: unknown, identity: WaIdentity, outbound: boolean, source: 'phone_echo' | 'history') {
    const message = obj(raw)
    const timestamp = Number(str(message.timestamp)) * 1000
    if (!str(message.id)?.startsWith('wamid.') || !str(message.type) || !hasUsableIdentity(identity) || identity.phone === business || !Number.isFinite(timestamp) || timestamp <= 0 || timestamp > Date.now() + 60_000) return
    if (source === 'history' && (timestamp >= activeMillis || timestamp < activeMillis - 181 * 86400_000)) return
    if (['reaction','edit','revoke','media_placeholder'].includes(String(message.type))) return
    messages.push({ message, identity, outbound, source })
  }
  // Meta also sends separate media messages as message_echoes in history.
  // Treat them as historical, never as newly received messages.
  for (const raw of arr(data.message_echoes)) {
    const item = obj(raw)
    if (phone(item.from) !== business) continue
    const identity = resolveInboundIdentity({ from: phone(item.to), from_user_id: str(item.to_user_id), from_parent_user_id: str(item.to_parent_user_id) })
    append(item, identity, true, field === 'history' ? 'history' : 'phone_echo')
  }
  if (field !== 'history') return messages
  for (const batch of arr(data.history)) {
    for (const raw of arr(obj(batch).threads)) {
      const thread = obj(raw); const ctx = obj(thread.context)
      const identity = resolveInboundIdentity({ from: phone(ctx.wa_id) || phone(thread.id), from_user_id: str(ctx.user_id), from_parent_user_id: str(ctx.parent_user_id) }, { profile: { username: str(ctx.username) } })
      for (const rawMessage of arr(thread.messages)) {
        const item = obj(rawMessage)
        const from = phone(item.from)
        const outbound = from === business
        if (!outbound && !(identity.phone && from === identity.phone) && !(identity.waUserId && item.from_user_id === identity.waUserId)) continue
        append(item, identity, outbound, 'history')
      }
    }
  }
  return messages
}

export function coexistenceContacts(value: unknown) {
  const contacts: WaIdentity[] = []
  for (const item of arr(obj(value).state_sync)) {
    const record = obj(item)
    // A phone address-book removal must never delete the CRM contact, deals or chat.
    if (record.type !== 'contact' || record.action !== 'add') continue
    const contact = obj(record.contact)
    const identity = resolveInboundIdentity({ from: phone(contact.phone_number), from_user_id: str(contact.user_id), from_parent_user_id: str(contact.parent_user_id) }, { profile: { name: str(contact.full_name) || str(contact.first_name), username: str(contact.username) } })
    if (hasUsableIdentity(identity)) contacts.push(identity)
  }
  return contacts
}

export function coexistenceHistoryProgress(value: unknown) {
  const entries = arr(obj(value).history).map(obj)
  const declined = entries.some(entry => arr(entry.errors).some(error => obj(error).code === 2593109))
  const values = entries.map(entry => obj(entry.metadata).progress).filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100)
  return { declined, progress: values.length ? Math.max(...values) : null }
}
