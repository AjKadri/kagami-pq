/**
 * The log operator's two lanes: a native transaction opens an EVM window, and
 * the window then lets plain EVM transactions through. Needs the operator's
 * account phrase, so it runs only for the operator.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { deriveUnifiedAccount, EthNativeSigner, openEvmWindowMsg } from "@qorechain/sdk";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { EVM_RPC, pub, qoreTestnet } from "./chain.js";

const CHAIN_ID = "qorechain-diana";
const REST = process.env.QORE_REST_URL ?? "https://api-testnet.qore.host";
const RPC = process.env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host";
const ACCOUNTS = process.env.ACCOUNTS_PATH ?? fileURLToPath(new URL("../../../.secrets/accounts.json", import.meta.url));
/** A window transaction uses about 190k gas, and the fee is paid on the limit. */
const WINDOW_GAS = 250_000;

const getJson = async (url: string): Promise<any> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
};

export async function loadOperator() {
  const op = await deriveUnifiedAccount(JSON.parse(readFileSync(ACCOUNTS, "utf8")).operator, 0);
  const account = privateKeyToAccount(op.privateKey as Hex);
  const wallet = createWalletClient({ account, chain: qoreTestnet, transport: http(EVM_RPC) });

  async function native(messages: Parameters<EthNativeSigner["sign"]>[0]["messages"]) {
    const { account: found } = await getJson(`${REST}/cosmos/auth/v1beta1/accounts/${op.cosmos}`);
    const base = found.base_account ?? found;
    const transport = await StargateClient.connect(RPC);
    try {
      const sent = await new EthNativeSigner(op, { signMode: "hybrid", rest: REST }).signAndBroadcast(transport, {
        chainId: CHAIN_ID, accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence ?? 0),
        fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(WINDOW_GAS * 0.15)) }], gas: String(WINDOW_GAS) }, messages,
      });
      for (let i = 0; ; i++) {
        try {
          const { tx_response: r } = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${sent.transactionHash}`);
          if (r.code !== 0) throw Object.assign(new Error(`native tx ${sent.transactionHash} failed: ${r.raw_log}`), { final: true });
          return sent.transactionHash;
        } catch (err) {
          if ((err as { final?: boolean }).final || i >= 20) throw err;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    } finally {
      transport.disconnect();
    }
  }

  /**
   * Open a window for exactly one EVM transaction, send it, and return its
   * receipt. With `target`, the chain refuses any other recipient.
   */
  async function sendInWindow(tx: { to?: Hex; data: Hex }, target?: Hex) {
    const gas = ((await pub.estimateGas({ account: account.address, ...tx })) * 13n) / 10n;
    const maxFeePerGas = (await pub.getGasPrice()) * 2n;
    const openTx = await native([
      openEvmWindowMsg({ sender: op.cosmos, blocks: 100, maxTxs: 1, maxValue: evmWindowCost({ gas, maxFeePerGas }), ...(target ? { allowedTargets: [target] } : {}) }),
    ]);
    const window = await evmWindowStatus({ rest: REST, address: op.cosmos });
    console.log("window opened:", openTx, JSON.stringify(window, (_, v) => (typeof v === "bigint" ? String(v) : v)));
    // Opening a window advances the nonce, so it is read only now.
    const nonce = await pub.getTransactionCount({ address: account.address });
    const hash = await wallet.sendTransaction({ ...tx, nonce, gas, maxFeePerGas, maxPriorityFeePerGas: 0n });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (receipt.status !== "success") throw new Error(`EVM tx ${hash} reverted (receipt status ${receipt.status})`);
    return { openTx, receipt };
  }

  return { address: account.address, cosmos: op.cosmos, sendInWindow };
}
