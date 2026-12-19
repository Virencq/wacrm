import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient as temporaryClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/ai/admin-client";
import { createClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
function denied() {
  return new Response("CRM access could not be verified. Return to AgentOS and retry or sign in to WACRM directly.", { status: 403, headers });
}

export async function POST(request: Request) {
  const secret = process.env.WACRM_SSO_SECRET ?? "";
  const origin = process.env.AGENTOS_UI_ORIGIN;
  if (!origin?.startsWith("https://") || request.headers.get("origin") !== origin ||
      !/^[a-f0-9]{64}$/.test(secret) ||
      request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
    return denied();
  try {
    const ticket = (await request.formData()).get("ticket");
    if (typeof ticket !== "string" || ticket.length > 220) return denied();
    const [version, account, owner, timestamp, nonce, mac, extra] = ticket.split(".");
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if (extra !== undefined || version !== "v1" || !uuid.test(account) || !uuid.test(owner) ||
        !/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{48}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(mac))
      return denied();
    const age = Math.floor(Date.now() / 1000) - Number(timestamp);
    const expected = createHmac("sha256", secret).update(ticket.slice(0, -65)).digest();
    if (age < -5 || age > 60 || !timingSafeEqual(expected, Buffer.from(mac, "hex"))) return denied();

    const admin = supabaseAdmin();
    const { error } = await admin.from("owner_sso_nonces").insert({ nonce });
    if (error) return denied();
    await admin.from("owner_sso_nonces").delete().lt("used_at", new Date(Date.now() - 86400000).toISOString());
    const { data: workspace } = await admin.from("accounts").select("id")
      .eq("id", account).eq("owner_user_id", owner).maybeSingle();
    if (!workspace) return denied();
    const { data: { user } } = await admin.auth.admin.getUserById(owner);
    if (!user?.email || !user.email_confirmed_at) return denied();
    const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email });
    if (link?.user?.id !== owner || !link.properties?.hashed_token) return denied();

    // Verify in isolation. Never place the service-role key or magic link in a browser.
    const isolated = temporaryClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data } = await isolated.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "email" });
    if (!data.session || data.user?.id !== owner) return denied();
    const { data: profile } = await isolated.from("profiles").select("account_id")
      .eq("user_id", owner).eq("account_id", account).eq("account_role", "owner").maybeSingle();
    if (!profile) return denied();
    const client = await createClient();
    const result = await client.auth.setSession({
      access_token: data.session.access_token, refresh_token: data.session.refresh_token,
    });
    if (result.error || result.data.user?.id !== owner) return denied();
    return new Response(null, { status: 303, headers: { ...headers, Location: "/dashboard" } });
  } catch {
    return denied();
  }
}
