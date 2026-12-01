/** M1 acceptance, live: a fresh registration is in the log within 1 block, with checkable proofs. */
import { deriveSealKeys } from "@qorechain/qoreseal";
import {
  entryLeafHash, verifyConsistency, verifyInclusion, verifyTreeHead, type LogEntry, type SignedTreeHead,
} from "kagami-pq";
import { persona, registerKem, sha3 } from "./lib/kem.js";

const LOG = process.env.LOG_URL ?? "http://127.0.0.1:8787";
const get = async <T = any>(path: string): Promise<T> => (await fetch(LOG + path)).json() as Promise<T>;
const publicKey = Buffer.from((await get("/v1/log-key")).publicKey, "hex");
const dana = await persona("dana");
const results: boolean[] = [];

// Alternate between two keys and finish on index 0, Dana's clean key.
for (const [run, index] of [0, 1, 0].entries()) {
  const mine = deriveSealKeys({ mnemonic: dana.mnemonic, index }).mlkemPublicKey;
  const before = await get<SignedTreeHead>("/v1/sth");
  const known = new Set<string>((await get(`/v1/address/${dana.native.address}`)).entries.map((e: any) => e.entry.txHash));

  let seen: { index: number; entry: LogEntry; head: number; at: number } | undefined;
  let done = false;
  const watcher = (async () => {
    while (!seen && !done) {
      const view = await get(`/v1/address/${dana.native.address}`);
      const hit = view.entries.find((e: any) => e.entry.txHash && !known.has(e.entry.txHash));
      if (hit) seen = { ...hit, head: view.head, at: Date.now() };
      else await new Promise((r) => setTimeout(r, 100));
    }
  })();
  const sentAt = Date.now();
  const tx = await registerKem(dana, mine);
  setTimeout(() => (done = true), 30_000).unref();
  await watcher;
  if (tx.code !== 0 || !seen) throw new Error(`run ${run}: tx code ${tx.code}, seen ${!!seen}`);

  const sth = await get<SignedTreeHead>("/v1/sth");
  const inclusion = await get(`/v1/proof/inclusion?index=${seen.index}&size=${sth.treeSize}`);
  const consistency = await get(`/v1/proof/consistency?first=${before.treeSize}&second=${sth.treeSize}`);
  const checks = {
    sameTx: seen.entry.kind !== "card" && seen.entry.txHash === tx.hash,
    keyHashMatches: seen.entry.kemKeySha3 === sha3(mine),
    blocksAfterTx: seen.head - tx.height,
    msFromSend: seen.at - sentAt,
    sthSignature: verifyTreeHead(sth, publicKey),
    inclusion: verifyInclusion({ leaf: entryLeafHash(seen.entry), index: seen.index, size: sth.treeSize, proof: inclusion.proof, root: sth.rootHash }),
    consistencyWithPreviousHead: verifyConsistency({ first: before.treeSize, second: sth.treeSize, firstRoot: before.rootHash, secondRoot: sth.rootHash, proof: consistency.proof }),
    tamperedEntryRejected: !verifyInclusion({ leaf: entryLeafHash({ ...seen.entry, kemKeySha3: "0".repeat(64) }), index: seen.index, size: sth.treeSize, proof: inclusion.proof, root: sth.rootHash }),
  };
  console.log(`run ${run + 1}: tx ${tx.hash} height ${tx.height} -> log #${seen.index}`, checks);
  results.push(checks.sameTx && checks.keyHashMatches && checks.blocksAfterTx <= 1 && checks.sthSignature && checks.inclusion && checks.consistencyWithPreviousHead && checks.tamperedEntryRejected);
}
const sth = await get<SignedTreeHead>("/v1/sth");
console.log("signed tree head:", { ...sth, signature: `${sth.signature.slice(0, 64)}… (${sth.signature.length / 2} bytes, ML-DSA-87)` });
console.log(results.every(Boolean) ? "M1 LIVE PASS" : "M1 LIVE FAIL", results);
process.exit(results.every(Boolean) ? 0 : 1);
