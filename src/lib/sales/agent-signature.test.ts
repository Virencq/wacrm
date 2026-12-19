import { describe, expect, it } from "vitest";
import { agentSignature } from "./agent-signature";
describe("agent signature", () => {
  it("signs text once and strips newlines from the name", () => {
    const signed = agentSignature("Hello", "Kamal\nKumar");
    expect(signed).toBe("Hello\n\nRegards,\nKamal Kumar\nNeway Sales Team");
    expect(agentSignature(signed, "Kamal Kumar")).toBe(signed);
  });
  it("leaves text unchanged without a profile name", () => {
    expect(agentSignature("Hello", null)).toBe("Hello");
  });
});
