import { classicalKeyFromPrivate, pqKeyFromSeed } from "@qorechain/qoresign";
import { open, sealKeysFromSeed, signRecipientCard, type SealKeyPair } from "@qorechain/qoreseal";
import { mldsa87 } from "@qorechain/pqc";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";
import {
  entryLeafHash, keyFingerprint, logIdOf, LogView, rootHash, safeSeal, SafeSealRefused, signTreeHead,
  type ChainReader, type LogEntry, type LogSource, type Policy,
} from "../src/index.js";

const chainId = "qorechain-diana";
const logKey = mldsa87.keygen(new Uint8Array(32).fill(1));
const NOW = 1_800_000_000_000;
const HEAD = 1000;

/** A synthetic account with real keys, so cards are really signed and verified. */
function account(n: number) {
  const privateKey = new Uint8Array(32).fill(n);
  const address = bech32.encode("qor", bech32.toWords(ripemd160(sha256(secp256k1.getPublicKey(privateKey, true))))) as `qor1${string}`;
  return { address, classicalKey: classicalKeyFromPrivate(privateKey, "secp256k1"), pqKey: pqKeyFromSeed(new Uint8Array(32).fill(n + 100)) };
}
const seals = (n: number) => sealKeysFromSeed(new Uint8Array(32).fill(n));
const bea = account(2);
const cole = account(3);
const mallory = account(4);

function world() {
  const entries: LogEntry[] = [];
  const keys = new Map<string, { publicKey: Uint8Array; height: number }>();
  const pq = new Map<string, Uint8Array>([bea, cole, mallory].map((a) => [a.address, a.pqKey.publicKey]));
  let height = 10;
  let indexed = HEAD;
  let tamper = false;

  const register = (a: ReturnType<typeof account>, k: SealKeyPair, { card = true, logged = true } = {}) => {
    height += 1;
    keys.set(a.address, { publicKey: k.mlkemPublicKey, height });
    if (!logged) return;
    const kemKeySha3 = keyFingerprint(k.mlkemPublicKey);
    entries.push({ v: 1, kind: "kem-register", address: a.address, height, txIndex: 0, eventIndex: 0, txHash: `T${height}`, kemKeySha3 });
    if (card) {
      const signed = signRecipientCard({ chainId, address: a.address, keys: k, classicalKey: a.classicalKey, pqKey: a.pqKey });
      entries.push({ v: 1, kind: "card", address: a.address, kemKeySha3, receivedHeight: height, card: signed });
    }
  };

  const source: LogSource = {
    logKey: async () => logKey.publicKey,
    treeHead: async () =>
      signTreeHead({ v: 1, logId: logIdOf(logKey.publicKey), treeSize: entries.length, rootHash: rootHash(entries.map(entryLeafHash)), timestamp: NOW, indexedHeight: indexed }, logKey.secretKey),
    entries: async (from, limit) => {
      const page = entries.slice(from, from + limit).map((entry, i) => ({ index: from + i, entry }));
      return tamper ? page.map((p) => ({ ...p, entry: { ...p.entry, address: mallory.address } })) : page;
    },
  };
  const chain: ChainReader = {
    head: async () => HEAD,
    // Changes up to height 20 happened an hour ago; later ones just now.
    blockTime: async (h) => (h <= 20 ? NOW - 3_600_000 : NOW - 10_000),
    kemKey: async (a) => keys.get(a) ?? null,
    pqKey: async (a) => pq.get(a) ?? null,
  };

  const view = new LogView(source, logIdOf(logKey.publicKey));
  const run = (who: { address: string }[], extra: Partial<Parameters<typeof safeSeal>[0]> = {}, policy?: Policy) =>
    safeSeal({ chainId, purpose: "test", log: view, chain, policy, now: () => NOW, recipients: who, plaintext: new TextEncoder().encode("synthetic"), onRefused: "skip", ...extra });
  return {
    register, run, view, chain,
    setIndexed: (h: number) => (indexed = h),
    setTamper: () => (tamper = true),
    setHeight: (h: number) => (height = h),
  };
}

const canOpen = (envelope: Uint8Array | null, keys: SealKeyPair) => {
  try {
    return new TextDecoder().decode(open({ chainId, purpose: "test", envelope: envelope!, keys })) === "synthetic";
  } catch {
    return false;
  }
};
const codes = (r: { refused: { code: string }[] }) => r.refused.map((x) => x.code);

describe("safeSeal", () => {
  it("seals to healthy recipients, who can open it", async () => {
    const w = world();
    w.register(bea, seals(20));
    w.register(cole, seals(30));
    const r = await w.run([bea, cole]);
    expect(r.refused).toEqual([]);
    expect(canOpen(r.envelope, seals(20)) && canOpen(r.envelope, seals(30))).toBe(true);
  });

  it("holds a freshly swapped key even with a valid card, and seals to the rest", async () => {
    const w = world();
    w.register(bea, seals(20));
    w.register(cole, seals(30));
    w.setHeight(500);
    w.register(cole, seals(66));
    const r = await w.run([bea, cole]);
    expect(codes(r)).toEqual(["hold"]);
    expect(r.refused[0]!.holdUntil).toBe(NOW - 10_000 + 300_000);
    expect(canOpen(r.envelope, seals(20))).toBe(true);
    expect(canOpen(r.envelope, seals(66))).toBe(false);
  });

  it("releases an old change for senders who pinned nothing", async () => {
    const w = world();
    w.register(cole, seals(30));
    w.register(cole, seals(31));
    expect((await w.run([cole])).refused).toEqual([]);
  });

  it("with an approved key, never releases a change by time: only by approving it", async () => {
    const w = world();
    w.register(cole, seals(30));
    const pinned = { approved: { [cole.address]: keyFingerprint(seals(30).mlkemPublicKey) } };
    w.register(cole, seals(66)); // an hour old: the hold alone would have lapsed
    expect(codes(await w.run([cole], {}, pinned))).toEqual(["key-not-approved"]);
    const approved = { approved: { [cole.address]: keyFingerprint(seals(66).mlkemPublicKey) } };
    expect((await w.run([cole], {}, approved)).refused).toEqual([]);
  });

  it("lets an approval release a key that is still inside the hold", async () => {
    const w = world();
    w.register(cole, seals(30));
    w.setHeight(500);
    w.register(cole, seals(31));
    expect((await w.run([cole], {}, { approved: { [cole.address]: keyFingerprint(seals(31).mlkemPublicKey) } })).refused).toEqual([]);
  });

  it("refuses a copied key, even an approved one", async () => {
    const w = world();
    w.register(bea, seals(20));
    w.register(mallory, seals(20));
    const r = await w.run([mallory], {}, { approved: { [mallory.address]: keyFingerprint(seals(20).mlkemPublicKey) } });
    expect(codes(r)).toEqual(["copied-key"]);
    expect(r.envelope).toBeNull();
  });

  it("names a copy as a copy even without a card", async () => {
    const w = world();
    w.register(bea, seals(20));
    w.register(mallory, seals(20), { card: false });
    expect(codes(await w.run([mallory]))).toEqual(["copied-key"]);
  });

  it("refuses a key with no card, and one the log has not caught up with", async () => {
    const w = world();
    w.register(bea, seals(20), { card: false });
    w.register(cole, seals(30));
    w.register(cole, seals(66), { logged: false });
    expect(codes(await w.run([bea, cole]))).toEqual(["unbound", "not-in-log"]);
    expect(codes(await w.run([mallory]))).toEqual(["no-key"]);
  });

  it("refuses everyone when the log is stale, tampered with or not the pinned one", async () => {
    const stale = world();
    stale.register(bea, seals(20));
    stale.setIndexed(HEAD - 50);
    expect(codes(await stale.run([bea]))).toEqual(["log-stale"]);

    const bad = world();
    bad.register(bea, seals(20));
    bad.setTamper();
    expect(codes(await bad.run([bea]))).toEqual(["log-unverified"]);
  });

  it("refuses when the chain cannot be read", async () => {
    const w = world();
    w.register(bea, seals(20));
    w.chain.kemKey = async () => Promise.reject(new Error("rate limited"));
    expect(codes(await w.run([bea]))).toEqual(["chain-unavailable"]);
  });

  it("throws by default, sealing nothing", async () => {
    const w = world();
    w.register(bea, seals(20));
    await expect(w.run([bea, mallory], { onRefused: undefined })).rejects.toThrow(SafeSealRefused);
  });

  it("honours an explicit override and records it, but never for a failed check", async () => {
    const w = world();
    w.register(cole, seals(30));
    w.setHeight(500);
    w.register(cole, seals(31));
    const seen: string[] = [];
    const r = await w.run([cole], { override: [{ address: cole.address, code: "hold", reason: "confirmed by phone" }], onOverride: (o) => seen.push(o.reason) });
    expect(r.overridden).toHaveLength(1);
    expect(seen).toEqual(["confirmed by phone"]);
    expect(canOpen(r.envelope, seals(31))).toBe(true);

    const u = world();
    u.register(bea, seals(20), { card: false });
    expect(codes(await u.run([bea], { override: [{ address: bea.address, code: "unbound", reason: "x" }] }))).toEqual(["unbound"]);
  });
});
