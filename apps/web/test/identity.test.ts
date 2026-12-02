import { describe, expect, it } from "vitest";
import { alertFor, secondsSince, setup, StepFailed, FUNDED_UQOR, type AlertLike, type Deps } from "../src/identity/flow.js";

const ADDR = "qor1abc";

/** A chain, faucet and log that remember what was done to them, and can be told to fail one step once. */
function world(failAt?: "funding" | "pqc" | "kem" | "card") {
  const calls: string[] = [];
  let balance = 0n;
  let pqc = false;
  let chainKey: string | null = null;
  let failing = failAt;
  const maybeFail = (step: string) => {
    if (failing === step) { failing = undefined; throw new Error(`${step} went wrong`); }
  };
  const deps: Deps = {
    fund: async () => { calls.push("fund"); maybeFail("funding"); balance = 200_000n; return { hash: "FUND1", already: false }; },
    balanceUqor: async () => balance,
    registerPqcKey: async () => { calls.push("pqc"); maybeFail("pqc"); pqc = true; return { hash: "PQC1" }; },
    chainKeyId: async () => chainKey,
    ownKeyId: () => "mine",
    registerKem: async () => { calls.push("kem"); maybeFail("kem"); chainKey = "mine"; return { hash: "KEM1" }; },
    publishCard: async () => { calls.push("card"); maybeFail("card"); },
  };
  return { deps, calls, pqcRegistered: () => pqc };
}

describe("identity setup", () => {
  it("funds, registers both keys and publishes the card, in that order, reporting each step", async () => {
    const w = world();
    const steps: string[] = [];
    const out = await setup(w.deps, ADDR, (s) => steps.push(s));
    expect(w.calls).toEqual(["fund", "pqc", "kem", "card"]);
    expect(out.fundingHash).toBe("FUND1");
    expect([...new Set(steps)]).toEqual(["funding", "pqc", "kem", "card"]);
  });

  it("a step that fails midway names itself, and trying again carries on without funding twice", async () => {
    const w = world("kem");
    const err = await setup(w.deps, ADDR).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(StepFailed);
    expect(err.step).toBe("kem");
    expect(err.message).toContain("kem went wrong");
    expect(w.calls).toEqual(["fund", "pqc", "kem"]);
    await setup(w.deps, ADDR);
    // Funded already, key already registered on chain once: only the failed part and the rest run.
    expect(w.calls).toEqual(["fund", "pqc", "kem", "pqc", "kem", "card"]);
    expect(w.calls.filter((c) => c === "fund")).toHaveLength(1);
  });

  it("a failed funding is retried as funding, and nothing after it ran", async () => {
    const w = world("funding");
    const err = await setup(w.deps, ADDR).then(() => null, (e) => e);
    expect(err.step).toBe("funding");
    expect(w.calls).toEqual(["fund"]);
    await setup(w.deps, ADDR);
    expect(w.calls.filter((c) => c === "fund")).toHaveLength(2);
  });

  it("a refresh after setup finished asks the faucet for nothing and registers nothing new on chain", async () => {
    const w = world();
    await setup(w.deps, ADDR);
    w.calls.length = 0;
    await setup(w.deps, ADDR);
    expect(w.calls).not.toContain("fund");
    expect(w.calls).not.toContain("kem");
  });

  it("an address that already holds the funds is not sent to the faucet", async () => {
    const w = world();
    const funded: Deps = { ...w.deps, balanceUqor: async () => FUNDED_UQOR };
    await setup(funded, ADDR);
    expect(w.calls).not.toContain("fund");
  });
});

describe("the takeover alert", () => {
  const alert = (rule: string, txHash: string, at: number): AlertLike => ({ rule, txHash, at, message: `${rule} on ${txHash}` });
  const noWait = async () => {};

  it("is the one for the takeover transaction, not the 'no card' alert raised earlier for the same address", async () => {
    const found = await alertFor("TAKEOVER", "R1", async () => [alert("R3", "KEM1", 1000), alert("R1", "TAKEOVER", 5000)], { wait: noWait });
    expect(found).toMatchObject({ rule: "R1", txHash: "TAKEOVER" });
  });

  it("does not take an R3 or another transaction's alert for it, and gives up cleanly", async () => {
    const found = await alertFor("TAKEOVER", "R1", async () => [alert("R3", "KEM1", 1000), alert("R1", "OTHER", 5000), alert("R3", "TAKEOVER", 6000)], { attempts: 3, wait: noWait });
    expect(found).toBeNull();
  });

  it("waits for the alert to appear", async () => {
    let n = 0;
    const found = await alertFor("TX", "R1", async () => (++n < 3 ? [] : [alert("R1", "TX", 7000)]), { wait: noWait });
    expect(found?.at).toBe(7000);
    expect(n).toBe(3);
  });

  it("times it from the press, never negative", () => {
    expect(secondsSince(10_000, 13_400)).toBe("3.4");
    expect(secondsSince(10_000, 9_000)).toBe("0.0");
    expect(secondsSince(10_000, null)).toBeNull();
  });
});
