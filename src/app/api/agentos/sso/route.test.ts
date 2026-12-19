import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { POST } from "./route";

const mocks = vi.hoisted(() => {
  const user = { id: "11111111-1111-1111-1111-111111111111", email: "owner@example.org", email_confirmed_at: "confirmed" };
  const query = {
    eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(), lt: vi.fn(), insert: vi.fn(),
    maybeSingle: vi.fn(),
  };
  const auth = {
    admin: { getUserById: async () => ({data:{user}}),
      generateLink: async () => ({data:{user,properties:{hashed_token:"hash"}}}) },
    verifyOtp: async () => ({data:{user,session:{access_token:"access",refresh_token:"refresh"}}}),
    setSession: vi.fn().mockResolvedValue({data:{user}}),
  };
  return { user, query, client: { from: () => query, auth } };
});
vi.mock("@/lib/ai/admin-client", () => ({supabaseAdmin: () => mocks.client}));
vi.mock("@/lib/supabase/server", () => ({createClient: () => mocks.client}));
vi.mock("@supabase/supabase-js", () => ({createClient: () => mocks.client}));

const origin = "https://portal.example.org";
const secret = "a".repeat(64);
function sign(age = 0) {
  const payload = ["v1", "22222222-2222-2222-2222-222222222222", mocks.user.id,
    Math.floor(Date.now()/1000)-age, "b".repeat(48)].join(".");
  return payload + "." + createHmac("sha256", secret).update(payload).digest("hex");
}
function send(ticket: string, source = origin) {
  return POST(new Request("https://example.org/api/agentos/sso", {
    method: "POST", headers: {origin: source}, body: new URLSearchParams({ticket}),
  }));
}
beforeEach(() => {
  vi.stubEnv("WACRM_SSO_SECRET", secret);
  vi.stubEnv("AGENTOS_UI_ORIGIN", origin);
  mocks.query.insert.mockResolvedValue({error:null});
  mocks.query.maybeSingle.mockResolvedValue({data:{id:"ok"}});
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("sets the owner session once and redirects without credentials", async () => {
  const ticket = process.env.TEST_CRM_HANDOFF || sign();
  const response = await send(ticket);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/dashboard");
  expect(mocks.query.eq).toHaveBeenCalledWith("owner_user_id",mocks.user.id);
  expect(mocks.query.eq).toHaveBeenCalledWith("account_role","owner");
  mocks.query.insert.mockResolvedValueOnce({error:{code:"23505"}});
  expect((await send(ticket)).status).toBe(403);
  expect(mocks.client.auth.setSession).toHaveBeenCalledTimes(1);
});
it("rejects expired, future, tampered and cross-origin tickets before database access", async () => {
  for (const ticket of [sign(61),sign(-10),sign().replace("1111","4444"),"invalid"])
    expect((await send(ticket)).status).toBe(403);
  expect((await send(sign(),"https://untrusted.example")).status).toBe(403);
  expect(mocks.query.insert).not.toHaveBeenCalled();
});
it("rejects a transferred workspace or missing owner profile", async () => {
  mocks.query.maybeSingle.mockResolvedValueOnce({data:null});
  expect((await send(sign())).status).toBe(403);
  mocks.query.maybeSingle.mockResolvedValueOnce({data:{}}).mockResolvedValueOnce({data:null});
  expect((await send(sign())).status).toBe(403);
  expect(mocks.client.auth.setSession).not.toHaveBeenCalled();
});
