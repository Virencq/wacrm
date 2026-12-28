import { describe, expect, it } from "vitest";
import { agentSignature } from "./agent-signature";
describe("agent signature", () => {
  it("signs text once and strips newlines from the name", () => {
    const signed = agentSignature("Hello", "Kamal\nKumar", "Example Company");
    expect(signed).toBe("Hello\n\nRegards,\nKamal Kumar\nExample Company Sales Team");
    expect(agentSignature(signed, "Kamal Kumar", "Example Company")).toBe(signed);
  });
  it("uses a neutral fallback when the account has no name", () => {
    expect(agentSignature("Hello", "Alex")).toBe("Hello\n\nRegards,\nAlex\nSales Sales Team");
  });
  it("leaves text unchanged without a profile name", () => {
    expect(agentSignature("Hello", null)).toBe("Hello");
  });
});
