/** Deploy KeyLogAnchor once. Contract creation has no recipient, so this window cannot be scoped. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { TESTNET_LOG_ID } from "kagami-pq";
import { encodeDeployData, type Hex } from "viem";
import { abi, pub, readAnchors } from "./chain.js";
import { loadOperator } from "./operator.js";

const RECORD = new URL("../../../docs/anchors.json", import.meta.url);
if (existsSync(RECORD)) throw new Error("docs/anchors.json exists: the contract is already deployed");

const artifact = JSON.parse(readFileSync(new URL("../../../contracts/out/KeyLogAnchor.sol/KeyLogAnchor.json", import.meta.url), "utf8"));
const operator = await loadOperator();
const { openTx, receipt } = await operator.sendInWindow({ data: encodeDeployData({ abi, bytecode: artifact.bytecode.object as Hex, args: [`0x${TESTNET_LOG_ID}`] }) });
const contract = receipt.contractAddress!;
if (!(await pub.getCode({ address: contract }))) throw new Error("no code at the new address");
await readAnchors(contract, { logId: TESTNET_LOG_ID, operator: operator.address });

const record = {
  chain: "qorechain-diana", evmChainId: 9800, contract, operator: operator.address, logId: TESTNET_LOG_ID,
  deploy: { tx: receipt.transactionHash, block: Number(receipt.blockNumber), receiptStatus: receipt.status, windowTx: openTx },
  anchors: [] as unknown[],
};
writeFileSync(RECORD, JSON.stringify(record, null, 2) + "\n");
console.log(record);
console.log("Pin the address and operator in packages/kagami-pq/src/pinned.ts.");
