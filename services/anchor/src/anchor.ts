/**
 * Anchor the log's current tree head, under an EVM window scoped to the anchor
 * contract. One attempt: a failure is written down and left for the next
 * scheduled run, never retried in a loop.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  checkAnchors, entryLeafHash, Follower, httpSource, rootHash, sthSigHash, TESTNET_ANCHOR, TESTNET_LOG_ID, verifyTreeHead,
} from "kagami-pq";
import { encodeFunctionData } from "viem";
import { abi, LOG_URL, readAnchors } from "./chain.js";
import { loadOperator } from "./operator.js";

const RECORD = process.env.ANCHOR_RECORD ?? fileURLToPath(new URL("../../../docs/anchors.json", import.meta.url));
const STATUS = process.env.ANCHOR_STATUS;
/** The operator holds only what anchoring needs. */
const CAP_QOR = 5;
const REST = process.env.QORE_REST_URL ?? "https://api-testnet.qore.host";

/** Replace, never half-write: the web server reads these files. */
const save = (path: string, value: unknown) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${path}.tmp`, path);
};

async function operatorBalanceQor(address: string): Promise<number | undefined> {
  try {
    const res = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${address}`, { signal: AbortSignal.timeout(15_000) });
    const { balances } = (await res.json()) as { balances: { denom: string; amount: string }[] };
    return Number(balances.find((b) => b.denom === "uqor")?.amount ?? 0) / 1e6;
  } catch {
    return undefined;
  }
}

let operatorAddress: string | undefined;

async function run(): Promise<{ note: string }> {
  const { contract, operator: pinned } = TESTNET_ANCHOR;
  const log = httpSource(LOG_URL);
  const operator = await loadOperator();
  operatorAddress = operator.cosmos;
  const before = await readAnchors(contract, { logId: TESTNET_LOG_ID, operator: pinned });

  // Never put the operator's signature under a log that disagrees with its own past.
  if (before.length) {
    const report = await checkAnchors(log, TESTNET_LOG_ID, before);
    if (!report.ok) throw new Error(`not anchoring: ${report.failures.join("; ")}`);
  }
  const follower = new Follower(log, TESTNET_LOG_ID);
  await follower.poll();
  const size = follower.size;
  if (size <= (before.at(-1)?.treeSize ?? 0)) return { note: `nothing new: all ${size} entries are already anchored` };

  const head = await log.treeHeadAt(size);
  if (!verifyTreeHead(head, await log.logKey()) || head.rootHash !== rootHash(follower.entries.map(entryLeafHash), size)) {
    throw new Error(`not anchoring: the stored head of size ${size} does not match the entries`);
  }
  const data = encodeFunctionData({ abi, functionName: "anchor", args: [BigInt(size), `0x${head.rootHash}`, `0x${sthSigHash(head)}`] });
  const { openTx, receipt } = await operator.sendInWindow({ to: contract, data }, contract);
  const latest = (await readAnchors(contract, { logId: TESTNET_LOG_ID, operator: pinned })).at(-1)!;
  if (latest.treeSize !== size || latest.rootHash !== head.rootHash) throw new Error("the contract does not hold what was sent");

  const record = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : { contract, anchors: [] };
  const anchored = {
    treeSize: size, rootHash: head.rootHash, sthSigHash: latest.sthSigHash, at: new Date().toISOString(),
    tx: receipt.transactionHash, block: Number(receipt.blockNumber), receiptStatus: receipt.status, windowTx: openTx,
  };
  record.anchors.push(anchored);
  save(RECORD, record);
  console.log("anchored:", anchored);
  return { note: `anchored ${size} entries` };
}

let outcome: { ok: boolean; note?: string; error?: string };
try {
  outcome = { ok: true, ...(await run()) };
  console.log(outcome.note);
} catch (err) {
  outcome = { ok: false, error: (err as Error).message.slice(0, 400) };
  console.error("anchor run FAILED:", (err as Error).message);
}
const balance = operatorAddress ? await operatorBalanceQor(operatorAddress) : undefined;
if (balance !== undefined && balance > CAP_QOR) console.warn(`operator holds ${balance} QOR: more than the ${CAP_QOR} QOR it should ever hold`);
if (balance !== undefined) console.log(`operator balance ${balance} QOR`);
if (STATUS) save(STATUS, { at: new Date().toISOString(), ...outcome, operatorBalanceQor: balance });
process.exit(outcome.ok ? 0 : 1);
