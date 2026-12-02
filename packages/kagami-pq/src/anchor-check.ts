/**
 * R4: does the log still agree with every tree head that was anchored on chain?
 * Needs no trust in the operator: it takes the anchors from the chain and
 * everything else from the log, and checks one against the other.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { entryLeafHash } from "./entry.js";
import { Follower, LogUnreachable, type LogSource } from "./follower.js";
import { rootHash, verifyConsistency } from "./merkle.js";
import { verifyTreeHead, type SignedTreeHead } from "./sth.js";

/** One tree head as the anchor contract holds it. Hashes are hex without 0x. */
export interface Anchor {
  treeSize: number;
  rootHash: string;
  sthSigHash: string;
}

export interface CheckableLog extends LogSource {
  /** The signed head the log stored when its tree had this size. */
  treeHeadAt(size: number): Promise<SignedTreeHead>;
  consistency(first: number, second: number): Promise<string[]>;
}

export interface AnchorReport {
  ok: boolean;
  /** True when the log could not be downloaded in time or at all: the check did not run, which is not a mismatch. */
  unreachable: boolean;
  /** What failed, in words; empty when everything agreed. */
  failures: string[];
  checks: string[];
  treeSize: number;
  anchors: number;
  /** Entries newer than the last anchor: only the operator's signature covers them yet. */
  unanchored: number;
}

export const sthSigHash = (sth: SignedTreeHead): string => bytesToHex(sha256(hexToBytes(sth.signature)));

export async function checkAnchors(log: CheckableLog, logId: string, anchors: Anchor[]): Promise<AnchorReport> {
  const failures: string[] = [];
  const checks: string[] = [];
  let unreachable = false;
  const follower = new Follower(log, logId);
  const report = (): AnchorReport => ({
    ok: failures.length === 0,
    unreachable,
    failures,
    checks,
    treeSize: follower.size,
    anchors: anchors.length,
    unanchored: follower.size - Math.min(follower.size, anchors.at(-1)?.treeSize ?? 0),
  });

  try {
    await follower.poll();
  } catch (err) {
    unreachable = err instanceof LogUnreachable;
    failures.push(unreachable ? `the log could not be downloaded: ${(err as Error).message}` : `the log does not verify on its own: ${(err as Error).message}`);
    return report();
  }
  const head = follower.head!;
  checks.push(`log key is the pinned one; ${follower.size} entries hash to the signed root ${head.rootHash}`);
  if (anchors.length === 0) {
    failures.push("nothing is anchored yet, so there is no history to hold the log to");
    return report();
  }

  const leaves = follower.entries.map(entryLeafHash);
  const key = await log.logKey();
  for (const [i, anchor] of anchors.entries()) {
    const name = `anchor ${i} (size ${anchor.treeSize})`;
    const previous = anchors[i - 1];
    if (previous && anchor.treeSize <= previous.treeSize) failures.push(`${name}: not larger than the one before it`);
    if (anchor.treeSize > leaves.length) {
      failures.push(`${name}: the log now has only ${leaves.length} entries, so anchored history is gone`);
      continue;
    }
    if (rootHash(leaves, anchor.treeSize) !== anchor.rootHash) {
      failures.push(`${name}: today's first ${anchor.treeSize} entries do not give the anchored root: history was rewritten`);
      continue;
    }
    // The log's own proof that the anchored tree is a prefix of today's.
    let proof: string[];
    try {
      proof = await log.consistency(anchor.treeSize, head.treeSize);
    } catch (err) {
      if (!(err instanceof LogUnreachable)) throw err;
      unreachable = true;
      failures.push(`${name}: the log could not be reached for its proof: ${err.message}`);
      return report();
    }
    if (!verifyConsistency({ first: anchor.treeSize, second: head.treeSize, firstRoot: anchor.rootHash, secondRoot: head.rootHash, proof })) {
      failures.push(`${name}: the consistency proof to the current head does not verify`);
      continue;
    }
    try {
      const signed = await log.treeHeadAt(anchor.treeSize);
      if (!verifyTreeHead(signed, key) || signed.treeSize !== anchor.treeSize || signed.rootHash !== anchor.rootHash) {
        failures.push(`${name}: the log's stored head for that size does not match what was anchored`);
        continue;
      }
      if (sthSigHash(signed) !== anchor.sthSigHash) {
        failures.push(`${name}: the stored signature is not the one whose hash was anchored`);
        continue;
      }
    } catch (err) {
      if (err instanceof LogUnreachable) {
        unreachable = true;
        failures.push(`${name}: the log could not be reached for its signed head: ${err.message}`);
        return report();
      }
      failures.push(`${name}: the log does not serve the head it signed: ${(err as Error).message}`);
      continue;
    }
    checks.push(`${name}: root matches, consistency proof verifies, signed head matches`);
  }
  return report();
}
