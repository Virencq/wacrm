import { NextResponse } from 'next/server'
import { requireRole, UnauthorizedError, ForbiddenError, toErrorResponse } from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { requestCoexistenceSync } from '@/lib/whatsapp/coexistence'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)
    const { type } = await request.json()
    if (type !== 'smb_app_state_sync' && type !== 'history') {
      return NextResponse.json({ error: 'Invalid sync type' }, { status: 400 })
    }
    const column = type === 'history' ? 'coexistence_history_request_id' : 'coexistence_contacts_request_id'
    const { data: config, error } = await supabase.from('whatsapp_config')
      .select('phone_number_id,access_token,connection_mode,coexistence_contacts_request_id')
      .eq('account_id', accountId).maybeSingle()
    if (error || !config || config.connection_mode !== 'coexistence') {
      return NextResponse.json({ error: 'Connect a coexistence number first' }, { status: 400 })
    }
    if (type === 'history' && (!config.coexistence_contacts_request_id ||
        config.coexistence_contacts_request_id === 'pending')) {
      return NextResponse.json({ error: 'Request contacts first' }, { status: 400 })
    }
    const { data: claim, error: claimError } = await supabase.from('whatsapp_config')
      .update({ [column]: 'pending' }).eq('account_id', accountId)
      .eq('phone_number_id', config.phone_number_id).is(column, null).select('id')
    if (claimError || !claim?.length) {
      return NextResponse.json({ error: 'This sync was already requested or needs review' }, { status: 409 })
    }
    try {
      const id = await requestCoexistenceSync(config.phone_number_id, decrypt(config.access_token), type)
      const { error: saveError } = await supabase.from('whatsapp_config').update({ [column]: id })
        .eq('account_id', accountId).eq('phone_number_id', config.phone_number_id)
      if (saveError) throw saveError
      return NextResponse.json({ success: true, request_id: id })
    } catch {
      return NextResponse.json({ error: 'Sync status is uncertain. Check Meta before retrying.' }, { status: 502 })
    }
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) return toErrorResponse(error)
    return NextResponse.json({ error: 'Could not request sync' }, { status: 500 })
  }
}
