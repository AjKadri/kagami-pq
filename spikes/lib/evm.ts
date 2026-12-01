/** Shared by the EVM-window scripts: the operator's native-lane signing and viem clients. */
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner } from "@qorechain/sdk";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadOperator } from "./accounts.js";
import { CHAIN_ID, confirmTx, EVM_RPC, getJson, REST, RPC } from "./chain.js";

export const op = await loadOperator();
export const chain = defineChain({ id: 9800, name: "QoreChain testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } });
export const account = privateKeyToAccount(op.privateKey as Hex);
if (account.address.toLowerCase() !== op.evm.toLowerCase()) throw new Error("EVM key does not match the unified address");
export const pub = createPublicClient({ chain, transport: http() });
export const wallet = createWalletClient({ account, chain, transport: http() });

/**
 * Gas limits sized from measured use (open ~190k, close ~170k, PQC key registration ~300k);
 * the fee is paid on the limit, so a generous limit is money spent.
 */
const GAS_LIMIT = { window: 250_000, register: 400_000 };
const GAS_PRICE_UQOR = 0.15;

export async function native(messages: Parameters<EthNativeSigner["sign"]>[0]["messages"], signMode: "hybrid" | "classical" = "hybrid", kind: keyof typeof GAS_LIMIT = "window") {
  const { account: acc } = await getJson(`${REST}/cosmos/auth/v1beta1/accounts/${op.cosmos}`);
  const base = acc.base_account ?? acc;
  const gas = GAS_LIMIT[kind];
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await new EthNativeSigner(op, { signMode, rest: REST }).signAndBroadcast(transport, {
      chainId: CHAIN_ID, accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence ?? 0),
      fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * GAS_PRICE_UQOR)) }], gas: String(gas) }, messages,
    });
    const onChain = await confirmTx(res.transactionHash);
    if (onChain.code !== 0) throw new Error(`native tx ${res.transactionHash} failed: ${onChain.rawLog}`);
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}
