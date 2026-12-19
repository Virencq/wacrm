import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => {
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(), maybeSingle: vi.fn(),
  };
  return { chain, getUser: vi.fn() };
});
vi.mock("@/lib/ai/admin-client", () => ({
  supabaseAdmin: () => ({ from: () => mocks.chain, auth: { admin: { getUserById: mocks.getUser } } }),
}));
const secret = "s".repeat(40);
function request(token = "a".repeat(43), auth = secret) {
  return POST(new Request("https://crm.example/api/agentos/activate/status", {
    method: "POST", headers: { Authorization: "Bearer " + auth },
    body: JSON.stringify({ token }),
  }));
}
beforeEach(() => vi.stubEnv("AGENTOS_PROVISIONING_SECRET", secret));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("fails closed for missing service authentication", async () => {
  expect((await request(undefined, "wrong")).status).toBe(401);
  expect(mocks.chain.select).not.toHaveBeenCalled();
});
it("keeps a registration pending until the email is verified", async () => {
  mocks.chain.maybeSingle.mockResolvedValueOnce({ data: { user_id: "owner" } });
  mocks.getUser.mockResolvedValueOnce({ data: { user: { email_confirmed_at: null } } });
  expect(await (await request()).json()).toEqual({ status: "verification_required" });
});
it("requires a verified owner and a matching workspace", async () => {
  mocks.chain.maybeSingle.mockResolvedValueOnce({ data: { user_id: "owner" } })
    .mockResolvedValueOnce({ data: { account_id: "company" } })
    .mockResolvedValueOnce({ data: { id: "company" } });
  mocks.getUser.mockResolvedValueOnce({ data: { user: { email_confirmed_at: "now" } } });
  expect(await (await request()).json()).toEqual({ status: "ready", owner: "owner", account: "company" });
  expect(mocks.chain.eq).toHaveBeenCalledWith("account_role", "owner");
  expect(mocks.chain.eq).toHaveBeenCalledWith("owner_user_id", "owner");
});
it("does not link an account whose owner was changed", async () => {
  mocks.chain.maybeSingle.mockResolvedValueOnce({ data: { user_id: "owner" } })
    .mockResolvedValueOnce({ data: { account_id: "company" } })
    .mockResolvedValueOnce({ data: null });
  mocks.getUser.mockResolvedValueOnce({ data: { user: { email_confirmed_at: "now" } } });
  expect((await request()).status).toBe(409);
});
