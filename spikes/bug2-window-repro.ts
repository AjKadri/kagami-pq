/** Repro: a call outside a window's allowed_targets is reported and classified as "exhausted". */
import { closeEvmWindowMsg, openEvmWindowMsg } from "@qorechain/sdk";
import { classifyEvmWindowRejection, evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { keccak256, type Hex } from "viem";
import { EVM_RPC, REST } from "./lib/chain.js";
import { account, chain, native, op, pub, wallet } from "./lib/evm.js";

const ALLOWED = "0xabfcf58d3e04ece63f0767014a7bb9c52007cb98"; // any contract; the S5 stand-in
const OUTSIDE = "0x000000000000000000000000000000000000dEaD" as Hex;
const GAS = 60_000n;
const feeCap = (await pub.getGasPrice()) * 2n;
const maxValue = evmWindowCost({ gas: GAS, maxFeePerGas: feeCap }) * 20n; // far more than needed
const open = (extra: { allowedTargets?: string[] }) => native([openEvmWindowMsg({ sender: op.cosmos, blocks: 600, maxTxs: 5, maxValue, ...extra })]);
const show = async (label: string) => {
  const w = await evmWindowStatus({ rest: REST, address: op.cosmos });
  console.log(label, JSON.stringify(w, (_, v) => (typeof v === "bigint" ? String(v) : v)));
};
const signOutside = async () => {
  const nonce = await pub.getTransactionCount({ address: account.address });
  return wallet.signTransaction({ chain, to: OUTSIDE, value: 0n, data: "0x", nonce, gas: GAS, maxFeePerGas: feeCap, maxPriorityFeePerGas: 0n });
};
const rpc = async (method: string, params: unknown[]) =>
  (await fetch(EVM_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();

console.log("1. open scoped window:", await open({ allowedTargets: [ALLOWED] }));
await show("   window:");
const raw = await signOutside();
const refusedHash = keccak256(raw);
const response = await rpc("eth_sendRawTransaction", [raw]);
console.log("2. send outside scope, hash of signed tx:", refusedHash);
console.log("   raw node response:", JSON.stringify(response));
console.log("   classifyEvmWindowRejection(raw error):", classifyEvmWindowRejection(response.error));
try {
  await pub.sendRawTransaction({ serializedTransaction: raw });
} catch (err) {
  console.log("   classifyEvmWindowRejection(viem error):", classifyEvmWindowRejection(err));
}
await show("3. window after refusal:");
console.log("   eth_getTransactionByHash(refused):", JSON.stringify((await rpc("eth_getTransactionByHash", [refusedHash])).result));

console.log("4. open unscoped window:", await open({}));
const control = await pub.sendRawTransaction({ serializedTransaction: await signOutside() });
const receipt = await pub.waitForTransactionReceipt({ hash: control, timeout: 60_000 });
console.log("   control, same call:", control, receipt.status, "block", String(receipt.blockNumber));
console.log("5. close window:", await native([closeEvmWindowMsg(op.cosmos)]));
