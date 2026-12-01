/** Anchor the log's current tree head, under an EVM window scoped to the anchor contract. */
import { readFileSync, writeFileSync } from "node:fs";
import {
  checkAnchors, entryLeafHash, Follower, httpSource, rootHash, sthSigHash, TESTNET_ANCHOR, TESTNET_LOG_ID, verifyTreeHead,
} from "kagami-pq";
import { encodeFunctionData } from "viem";
import { abi, LOG_URL, readAnchors } from "./chain.js";
import { loadOperator } from "./operator.js";

const RECORD = new URL("../../../docs/anchors.json", import.meta.url);
const { contract, operator: pinned } = TESTNET_ANCHOR;
const log = httpSource(LOG_URL);
const before = await readAnchors(contract, { logId: TESTNET_LOG_ID, operator: pinned });

// Never put an operator's signature under a log that disagrees with its own past.
if (before.length) {
  const report = await checkAnchors(log, TESTNET_LOG_ID, before);
  if (!report.ok) throw new Error(`not anchoring: ${report.failures.join("; ")}`);
}
const follower = new Follower(log, TESTNET_LOG_ID);
await follower.poll();
const size = follower.size;
if (size <= (before.at(-1)?.treeSize ?? 0)) {
  console.log(`nothing new: ${size} entries, already anchored`);
  process.exit(0);
}
const head = await log.treeHeadAt(size);
if (!verifyTreeHead(head, await log.logKey()) || head.rootHash !== rootHash(follower.entries.map(entryLeafHash), size)) {
  throw new Error(`not anchoring: the stored head of size ${size} does not match the entries`);
}

const operator = await loadOperator();
const data = encodeFunctionData({ abi, functionName: "anchor", args: [BigInt(size), `0x${head.rootHash}`, `0x${sthSigHash(head)}`] });
const { openTx, receipt } = await operator.sendInWindow({ to: contract, data }, contract);
const latest = (await readAnchors(contract, { logId: TESTNET_LOG_ID, operator: pinned })).at(-1)!;
if (latest.treeSize !== size || latest.rootHash !== head.rootHash) throw new Error("the contract does not hold what was sent");

const record = JSON.parse(readFileSync(RECORD, "utf8"));
const anchored = {
  treeSize: size, rootHash: head.rootHash, sthSigHash: latest.sthSigHash,
  tx: receipt.transactionHash, block: Number(receipt.blockNumber), receiptStatus: receipt.status, windowTx: openTx,
};
record.anchors.push(anchored);
writeFileSync(RECORD, JSON.stringify(record, null, 2) + "\n");
console.log("anchored:", anchored);
