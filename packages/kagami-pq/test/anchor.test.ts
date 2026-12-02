import { mldsa87 } from "@qorechain/pqc";
import { describe, expect, it } from "vitest";
import {
  checkAnchors, consistencyProof, LogUnreachable, entryLeafHash, logIdOf, rootHash, signTreeHead, sthSigHash,
  type Anchor, type CheckableLog, type LogEntry, type SignedTreeHead,
} from "../src/index.js";

const key = mldsa87.keygen(new Uint8Array(32).fill(7));
const logId = logIdOf(key.publicKey);

const entry = (i: number, keySha3 = `k${i}`): LogEntry => ({
  v: 1, kind: "kem-register", address: `qor1${"a".repeat(38)}`, height: i + 1, txIndex: 0, eventIndex: 0,
  txHash: `T${i}`, kemKeySha3: keySha3,
});

const head = (entries: LogEntry[], size = entries.length): SignedTreeHead =>
  signTreeHead({ v: 1, logId, treeSize: size, rootHash: rootHash(entries.map(entryLeafHash), size), timestamp: size, indexedHeight: size }, key.secretKey);

/** A log as an operator would serve it: whatever entries it holds now, signed with its real key. */
function serving(entries: LogEntry[], stored: SignedTreeHead[]): CheckableLog {
  const leaves = entries.map(entryLeafHash);
  return {
    logKey: async () => key.publicKey,
    treeHead: async () => head(entries),
    entries: async (from, limit) => entries.slice(from, from + limit).map((e, i) => ({ index: from + i, entry: e })),
    treeHeadAt: async (size) => {
      const found = stored.find((s) => s.treeSize === size);
      if (!found) throw new Error("404");
      return found;
    },
    consistency: async (first, second) => consistencyProof(leaves, first, second),
  };
}

const original = Array.from({ length: 9 }, (_, i) => entry(i));
const stored = [head(original, 4), head(original, 7)];
const anchors: Anchor[] = stored.map((s) => ({ treeSize: s.treeSize, rootHash: s.rootHash, sthSigHash: sthSigHash(s) }));

describe("R4: the log against its anchors", () => {
  it("passes an honest log and counts what is not yet anchored", async () => {
    const report = await checkAnchors(serving(original, stored), logId, anchors);
    expect(report.failures).toEqual([]);
    expect(report).toMatchObject({ ok: true, anchors: 2, treeSize: 9, unanchored: 2 });
  });

  it("catches a rewritten entry even when the operator re-signs everything", async () => {
    const forged = original.map((e, i) => (i === 2 ? entry(2, "forged") : e));
    const report = await checkAnchors(serving(forged, [head(forged, 4), head(forged, 7)]), logId, anchors);
    expect(report.ok).toBe(false);
    expect(report.failures.join(" ")).toContain("history was rewritten");
  });

  it("catches a log cut back to before an anchor", async () => {
    const report = await checkAnchors(serving(original.slice(0, 5), stored), logId, anchors);
    expect(report.failures.join(" ")).toContain("anchored history is gone");
  });

  it("catches a signature that is not the anchored one", async () => {
    const other = [{ ...anchors[0]!, sthSigHash: "00".repeat(32) }];
    const report = await checkAnchors(serving(original, stored), logId, other);
    expect(report.failures.join(" ")).toContain("not the one whose hash was anchored");
  });

  it("does not pass when there is nothing to compare with", async () => {
    expect((await checkAnchors(serving(original, stored), logId, [])).ok).toBe(false);
  });

  it("refuses a log signed by another key", async () => {
    const report = await checkAnchors(serving(original, stored), "ab".repeat(32), anchors);
    expect(report.ok).toBe(false);
  });

  it("a log that cannot be reached in time is reported as unreachable, never as a mismatch", async () => {
    const timeout = () => { throw new LogUnreachable("The operation was aborted due to timeout"); };
    for (const broken of [{ treeHead: async () => timeout() }, { consistency: async () => timeout() }, { treeHeadAt: async () => timeout() }]) {
      const report = await checkAnchors({ ...serving(original, stored), ...broken }, logId, anchors);
      expect(report).toMatchObject({ ok: false, unreachable: true });
      expect(report.failures.join(" ")).not.toContain("rewritten");
    }
  });

  it("a real mismatch is not unreachable", async () => {
    const forged = original.map((e, i) => (i === 2 ? entry(2, "forged") : e));
    const report = await checkAnchors(serving(forged, [head(forged, 4), head(forged, 7)]), logId, anchors);
    expect(report).toMatchObject({ ok: false, unreachable: false });
  });
});
