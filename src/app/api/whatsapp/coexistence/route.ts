import { NextResponse } from 'next/server'
import { requireRole, UnauthorizedError, ForbiddenError, toErrorResponse } from '@/lib/auth/account'

export async function GET() {
  try {
    await requireRole('admin')
    const appId = process.env.META_APP_ID
    const configId = process.env.META_EMBEDDED_SIGNUP_CONFIG_ID
    return NextResponse.json({ configured: !!(appId && configId && process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN),
      appId: appId || null, configId: configId || null }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) return toErrorResponse(error)
    return NextResponse.json({ error: 'Could not load signup settings' }, { status: 500 })
  }
}
