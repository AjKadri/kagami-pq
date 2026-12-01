/** S5: deploy under an unscoped EVM window, call under a scoped one, from Node with no wallet. */
import { readFileSync } from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { buildRegisterPqcKeyMsg, closeEvmWindowMsg, EthNativeSigner, fetchPqcStatus, openEvmWindowMsg, signProofOfPossession } from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadOperator } from "./lib/accounts.js";
import { balanceUqor, CHAIN_ID, confirmTx, EVM_RPC, getJson, REST, RPC } from "./lib/chain.js";

const op = await loadOperator();
const balance = await balanceUqor(op.cosmos);
if (balance === 0n) throw new Error(`operator ${op.cosmos} has no funds yet`);
console.log({ operator: op.cosmos, evm: op.evm, balanceUqor: balance });

const chain = defineChain({ id: 9800, name: "QoreChain testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });
const account = privateKeyToAccount(op.privateKey as Hex);
if (account.address.toLowerCase() !== op.evm.toLowerCase()) throw new Error("EVM key does not match the unified address");
const pub = createPublicClient({ chain, transport: http() });
const wallet = createWalletClient({ account, chain, transport: http() });

async function native(messages: Parameters<EthNativeSigner["sign"]>[0]["messages"], signMode: "hybrid" | "classical" = "hybrid") {
  const { account: acc } = await getJson(`${REST}/cosmos/auth/v1beta1/accounts/${op.cosmos}`);
  const base = acc.base_account ?? acc;
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await new EthNativeSigner(op, { signMode, rest: REST }).signAndBroadcast(transport, {
      chainId: CHAIN_ID, accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence ?? 0),
      fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" }, messages,
    });
    const onChain = await confirmTx(res.transactionHash);
    if (onChain.code !== 0) throw new Error(`native tx ${res.transactionHash} failed: ${onChain.rawLog}`);
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

if (!(await fetchPqcStatus({ rest: REST, address: op.cosmos })).registered) {
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: op.cosmos, keypair: op.pqc });
  console.log("PQC key registration:", await native([buildRegisterPqcKeyMsg(op.cosmos, { pqcKeypair: op.pqc, proofOfPossession })], "classical"));
}

const GAS = 600_000n;
const feeCap = (await pub.getGasPrice()) * 2n;
const maxValue = evmWindowCost({ gas: GAS, maxFeePerGas: feeCap }) * 2n;
const open = (extra: { allowedTargets?: string[] }) => native([openEvmWindowMsg({ sender: op.cosmos, blocks: 600, maxTxs: 2, maxValue, ...extra })]);
// Opening a window advances the nonce, so it is read only after opening.
const send = async (tx: { to?: Hex; data: Hex }) => {
  const nonce = await pub.getTransactionCount({ address: account.address });
  const hash = await wallet.sendTransaction({ ...tx, nonce, gas: GAS, maxFeePerGas: feeCap, maxPriorityFeePerGas: 0n });
  return pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
};

const artifact = JSON.parse(readFileSync(new URL("./s5/out/AnchorSpike.sol/AnchorSpike.json", import.meta.url), "utf8"));

console.log("open unscoped window:", await open({}));
const deploy = await send({ data: artifact.bytecode.object });
const anchor = deploy.contractAddress!;
console.log("deploy:", { hash: deploy.transactionHash, status: deploy.status, contract: anchor });

console.log("open scoped window:", await open({ allowedTargets: [anchor] }));
console.log("window:", await evmWindowStatus({ rest: REST, address: op.cosmos }));
const root = keccak256(toHex("kagami-s5"));
const data = encodeFunctionData({ abi: artifact.abi, functionName: "anchor", args: [1n, root] });
const call = await send({ to: anchor, data });
const stored = await pub.readContract({ address: anchor, abi: artifact.abi, functionName: "root" });
console.log("scoped call:", { hash: call.transactionHash, status: call.status, rootStored: stored === root });

const outsideTx = { to: "0x000000000000000000000000000000000000dEaD" as Hex, data: "0x" as Hex };
let refused = false;
try {
  const r = await send(outsideTx);
  console.log("call outside the scope: ACCEPTED, scope not enforced", r.transactionHash);
} catch (err) {
  refused = true;
  const e = err as { details?: string; message: string };
  console.log("call outside the scope: refused:", e.details ?? e.message);
}
// Control: the identical transaction goes through once the window has no target list.
console.log("reopen unscoped window:", await open({}));
const control = await send(outsideTx);
console.log("control, same call unscoped:", { hash: control.transactionHash, status: control.status });
console.log("close window:", await native([closeEvmWindowMsg(op.cosmos)]));
console.log(deploy.status === "success" && call.status === "success" && stored === root && refused && control.status === "success" ? "S5 PASS" : "S5 FAIL");
