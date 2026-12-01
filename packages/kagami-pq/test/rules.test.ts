import { describe, expect, it } from "vitest";
import { RuleState, type CardEntry, type KemEntry } from "../src/index.js";

const reg = (address: string, key: string, height: number): KemEntry => ({
  v: 1, kind: "kem-register", address, height, txIndex: 0, eventIndex: 0, txHash: `${address}${height}`, kemKeySha3: key,
});
const card = (address: string, kemKeySha3: string): CardEntry => ({ v: 1, kind: "card", address, kemKeySha3, receivedHeight: 1, card: {} as CardEntry["card"] });
const feed = () => {
  const state = new RuleState();
  let i = 0;
  return { state, add: (e: KemEntry | CardEntry) => state.apply(i++, e).map((f) => f.rule) };
};

describe("monitor rules", () => {
  it("R1: a different key is a change; the same key again is not", () => {
    const { state, add } = feed();
    expect(add(reg("cole", "k1", 1))).toEqual(["R3"]);
    add(card("cole", "k1"));
    expect(add(reg("cole", "k1", 2))).toEqual([]);
    expect(add(reg("cole", "attacker", 3))).toEqual(["R1", "R3"]);
    expect(state.status("cole").changed).toMatchObject({ height: 3, previousKeySha3: "k1" });
    expect(state.status("cole").bound).toBe(false);
  });

  it("R1: remove then register a different key still counts", () => {
    const { add } = feed();
    add(reg("cole", "k1", 1));
    expect(add({ ...reg("cole", "x", 2), kind: "kem-remove", kemKeySha3: null })).toEqual([]);
    expect(add(reg("cole", "k2", 3))).toContain("R1");
  });

  it("R2: flags every holder after the first, and keeps flagging after the owner moves on", () => {
    const { state, add } = feed();
    add(reg("bea", "bk", 1));
    expect(add(reg("mallory", "bk", 2))).toContain("R2");
    expect(state.status("mallory").copiedFrom).toBe("bea");
    expect(state.status("bea").copiedFrom).toBeNull();
    add(reg("bea", "bk2", 3));
    expect(state.status("mallory").copiedFrom).toBe("bea");
  });

  it("R3: a card for the current key binds it; a card for another key does not", () => {
    const { state, add } = feed();
    add(reg("dana", "k1", 1));
    add(card("dana", "other"));
    expect(state.status("dana").bound).toBe(false);
    add(card("dana", "k1"));
    expect(state.status("dana").bound).toBe(true);
  });

  it("ignores an older event that arrives late", () => {
    const { state, add } = feed();
    add(reg("cole", "new", 10));
    expect(add(reg("cole", "old", 5))).toEqual([]);
    expect(state.status("cole").registered?.kemKeySha3).toBe("new");
  });
});
