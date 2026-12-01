import { mldsa87 } from "@qorechain/pqc";
import { entryLeafHash, Follower, logIdOf, rootHash, signTreeHead, type KemEntry, type LogEntry, type LogSource } from "kagami-pq";
import { describe, expect, it } from "vitest";
import { AlertBook } from "../src/alerts.js";

const key = mldsa87.keygen(new Uint8Array(32).fill(5));
const reg = (address: string, k: string, height: number): KemEntry => ({
  v: 1, kind: "kem-register", address, height, txIndex: 0, eventIndex: 0, txHash: `${address}${height}`, kemKeySha3: k,
});

function fakeLog(list: LogEntry[], signer = key) {
  const source: LogSource = {
    logKey: async () => signer.publicKey,
    treeHead: async () =>
      signTreeHead({ v: 1, logId: logIdOf(signer.publicKey), treeSize: list.length, rootHash: rootHash(list.map(entryLeafHash)), timestamp: 1, indexedHeight: 1 }, signer.secretKey),
    entries: async (from, limit) => list.slice(from, from + limit).map((entry, i) => ({ index: from + i, entry })),
  };
  return { list, source };
}

describe("Follower", () => {
  it("returns new entries covered by a signed head", async () => {
    const log = fakeLog([reg("a", "1", 1)]);
    const f = new Follower(log.source, logIdOf(key.publicKey));
    expect(await f.poll()).toHaveLength(1);
    log.list.push(reg("a", "2", 2));
    expect((await f.poll()).map((x) => x.index)).toEqual([1]);
  });
  it("catches a rewritten old entry", async () => {
    const log = fakeLog([reg("a", "1", 1), reg("b", "2", 2)]);
    const f = new Follower(log.source, logIdOf(key.publicKey));
    await f.poll();
    log.list[0] = reg("a", "evil", 1);
    await expect(f.poll()).rejects.toThrow(/do not match the signed root/);
    log.list.push(reg("c", "3", 3));
    await expect(f.poll()).rejects.toThrow(/do not match the signed root/);
    expect(f.size).toBe(2);
  });
  it("catches a shrunken log and a different log key", async () => {
    const log = fakeLog([reg("a", "1", 1), reg("b", "2", 2)]);
    const f = new Follower(log.source, logIdOf(key.publicKey));
    await f.poll();
    log.list.pop();
    await expect(f.poll()).rejects.toThrow(/shrank/);
    const other = fakeLog([], mldsa87.keygen(new Uint8Array(32).fill(6)));
    await expect(new Follower(other.source, logIdOf(key.publicKey)).poll()).rejects.toThrow(/not the pinned log/);
  });
});

describe("AlertBook", () => {
  it("raises R1 with a hold window and publishes it to subscribers", async () => {
    const book = new AlertBook(300_000, async () => Date.now());
    const seen: string[] = [];
    book.subscribe((a) => seen.push(a.rule));
    await book.add(0, reg("cole", "k1", 1), false);
    await book.add(1, reg("cole", "k2", 2), true);
    expect(seen).toEqual(["R1", "R3"]);
    expect((await book.status("cole")).holdUntil).toBeGreaterThan(Date.now() + 290_000);
  });
  it("applies a hold to a recent change replayed at startup, and lets an old one lapse", async () => {
    for (const [age, held] of [[10_000, true], [400_000, false]] as const) {
      const book = new AlertBook(300_000, async () => Date.now() - age);
      await book.add(0, reg("cole", "k1", 1), false);
      await book.add(1, reg("cole", "k2", 2), false);
      expect((await book.status("cole")).holdUntil !== null).toBe(held);
    }
  });
  it("resolves an unbound alert once the card is logged", async () => {
    const book = new AlertBook(300_000, async () => Date.now());
    await book.add(0, reg("cole", "k1", 1), true);
    expect(book.alerts[0]).toMatchObject({ rule: "R3" });
    await book.add(1, { v: 1, kind: "card", address: "cole", kemKeySha3: "k1", receivedHeight: 1, card: {} as never }, true);
    expect(book.alerts[0]!.resolved).toBe(true);
  });
  it("holds from now when the block time cannot be read", async () => {
    const book = new AlertBook(300_000, async () => Promise.reject(new Error("rpc down")));
    await book.add(0, reg("cole", "k1", 1), false);
    await book.add(1, reg("cole", "k2", 2), false);
    expect((await book.status("cole")).holdUntil).not.toBeNull();
  });
});
