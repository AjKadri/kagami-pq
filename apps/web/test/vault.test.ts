import { envelopeToText, recipientOf, seal } from "@qorechain/qoreseal";
import { demoSealKeys, type DemoKeyLabel, type PersonaId } from "kagami-pq/demo";
import { describe, expect, it } from "vitest";
import { openAs, type Secret } from "../src/vault.js";

/** A secret sealed to one demo key, the way the vault would store it. */
function sealedTo(who: PersonaId, label: DemoKeyLabel): Secret {
  const envelope = seal({
    chainId: "qorechain-diana",
    purpose: "kagami-vault",
    recipients: [recipientOf(demoSealKeys(who, label))],
    plaintext: new TextEncoder().encode("synthetic value"),
  });
  return { name: "STRIPE_KEY", version: 1, envelope: envelopeToText(envelope), sealedTo: [], skipped: [], sealedAt: "" };
}

describe("openAs Mallory (the account thief)", () => {
  // The key put on Bea's account in the guided story is a different key from the one put on Cole's.
  it("reads what was sealed to the key Mallory put on Bea's account", () => {
    expect(openAs(sealedTo("bea", "attacker"), "attacker").ok).toBe(true);
  });
  it("reads what was sealed to the keys Mallory put on Cole's account", () => {
    expect(openAs(sealedTo("cole", "attacker"), "attacker").ok).toBe(true);
    expect(openAs(sealedTo("cole", "attacker-unbound"), "attacker").ok).toBe(true);
  });
  it("reads what was sealed to Mallory's own keys", () => {
    expect(openAs(sealedTo("mallory", "own-0"), "attacker").ok).toBe(true);
  });
  it("cannot read what was sealed to a team member's own key", () => {
    for (const who of ["dana", "ade", "bea", "cole"] as const) expect(openAs(sealedTo(who, "own-0"), "attacker").ok).toBe(false);
  });
});

describe("openAs a team member", () => {
  it("opens only what was sealed to that member's keys", () => {
    const toBea = sealedTo("bea", "own-0");
    expect(openAs(toBea, "bea").ok).toBe(true);
    expect(openAs(toBea, "cole").ok).toBe(false);
    expect(openAs(toBea, "attacker").ok).toBe(false);
  });
});
