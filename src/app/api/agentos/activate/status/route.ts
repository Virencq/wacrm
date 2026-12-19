import { timingSafeEqual } from "node:crypto";
import { hashInviteToken } from "@/lib/auth/invitations";
import { supabaseAdmin } from "@/lib/ai/admin-client";

export async function POST(request: Request) {
  const secret = process.env.AGENTOS_PROVISIONING_SECRET;
  if (!secret || secret.length < 32) return new Response(null, { status: 503 });
  const expected = Buffer.from("Bearer " + secret);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== received.length || !timingSafeEqual(expected, received))
    return new Response(null, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token))
    return new Response(null, { status: 400 });
  const admin = supabaseAdmin();
  const { data: receipt, error } = await admin.from("agentos_registration_receipts")
    .select("user_id").eq("token_hash", hashInviteToken(body.token))
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) return new Response(null, { status: 503 });
  const headers = { "Cache-Control": "no-store" };
  if (!receipt) return Response.json({ status: "pending" }, { headers });
  const { data: result, error: userError } = await admin.auth.admin.getUserById(receipt.user_id);
  if (userError) return new Response(null, { status: 503 });
  if (!result.user?.email_confirmed_at) return Response.json({ status: "verification_required" }, { headers });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("account_id").eq("user_id", receipt.user_id).eq("account_role", "owner").maybeSingle();
  if (profileError) return new Response(null, { status: 503 });
  if (!profile) return new Response(null, { status: 409 });
  const { data: account, error: accountError } = await admin.from("accounts")
    .select("id").eq("id", profile.account_id).eq("owner_user_id", receipt.user_id).maybeSingle();
  if (accountError) return new Response(null, { status: 503 });
  if (!account) return new Response(null, { status: 409 });
  return Response.json({ status: "ready", account: account.id, owner: receipt.user_id }, { headers });
}
