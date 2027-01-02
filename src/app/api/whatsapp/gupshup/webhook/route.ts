import {
  classifyGupshupProbeRequest,
  GUPSHUP_PROBE_MAX_BYTES,
  GUPSHUP_WEBHOOK_HEADER,
  gupshupSecretMatches,
  loadGupshupProbeConfig,
} from '@/lib/whatsapp/gupshup-webhook-probe'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

export const runtime = 'nodejs'

function empty(status: number) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

// A URL reachability check is harmless and returns no account details.
// Real data is only accepted via POST and is never processed in probe mode.
export async function GET() {
  return empty(loadGupshupProbeConfig(process.env) ? 200 : 404)
}

export async function POST(request: Request) {
  const config = loadGupshupProbeConfig(process.env)
  if (!config) return empty(404)
  const secret = request.headers.get(GUPSHUP_WEBHOOK_HEADER)
  if (!gupshupSecretMatches(config.secret, secret)) return empty(401)
  const rawBody = await readCappedBody(request, GUPSHUP_PROBE_MAX_BYTES)
  if (rawBody === null) return empty(413)
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return empty(400)
  }
  return empty(classifyGupshupProbeRequest(payload, config, secret))
}
