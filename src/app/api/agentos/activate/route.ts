import { timingSafeEqual } from "node:crypto";
import { generateInviteToken } from "@/lib/auth/invitations";
import { supabaseAdmin } from "@/lib/ai/admin-client";

export async function POST(request: Request) {
  const secret = process.env.AGENTOS_PROVISIONING_SECRET;
  if (!secret || secret.length < 32) return new Response(null, { status: 503 });
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
    return new Response(null, { status: 401 });

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const company = typeof body?.company === "string" ? body.company.trim() : "";
  if (!company || company.length > 150 || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return new Response(null, { status: 400 });
  const { token, hash } = generateInviteToken();
  const { error } = await supabaseAdmin().from("agentos_activations")
    .upsert({ email, company, token_hash: hash, expires_at: new Date(Date.now() + 1800000).toISOString() });
  if (error) return new Response(null, { status: 503 });
  return Response.json({ path: "/signup?activation=" + token, expiresInSeconds: 1800 },
    { headers: { "Cache-Control": "no-store" } });
}
