import { afterEach, expect, it, vi } from "vitest";
import { hashInviteToken } from "@/lib/auth/invitations";
import { POST } from "./route";

const upsert = vi.hoisted(() => vi.fn().mockResolvedValue({ error: null }));
vi.mock("@/lib/ai/admin-client", () => ({
  supabaseAdmin: () => ({ from: () => ({ upsert }) }),
}));
const key = "x".repeat(64);
function send(secret = key, email = "Test@Example.com") {
  return POST(new Request("https://example.com/api/agentos/activate", {
    method: "POST", headers: { authorization: "Bearer " + secret },
    body: JSON.stringify({ email, company: "Example" }),
  }));
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("fails closed without server authorization", async () => {
  vi.stubEnv("AGENTOS_PROVISIONING_SECRET", "");
  expect((await send()).status).toBe(503);
  vi.stubEnv("AGENTOS_PROVISIONING_SECRET", key);
  expect((await send("y".repeat(64))).status).toBe(401);
  expect((await send(key, "invalid")).status).toBe(400);
  expect(upsert).not.toHaveBeenCalled();
});
it("stores only the digest and returns a non-cacheable activation path", async () => {
  vi.stubEnv("AGENTOS_PROVISIONING_SECRET", key);
  const response = await send();
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { path } = await response.json();
  expect(path).toMatch(/^\/signup\?activation=[\w-]{43}$/);
  expect(upsert).toHaveBeenCalledWith({
    email: "test@example.com", company: "Example",
    token_hash: hashInviteToken(path.split("=")[1]), expires_at: expect.any(String),
  });
});
