/** Sends test QOR from the dedicated faucet account. The faucet phrase is only ever read here, on the server. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient, deriveNativeAccount, derivePqcCanonical, directSignerFromPrivateKey, ensurePqcRegistered } from "@qorechain/sdk";

export const FAUCET_PATH = process.env.FAUCET_PATH ?? fileURLToPath(new URL("../../../.secrets/faucet.json", import.meta.url));
const REST = process.env.QORE_REST_URL ?? "https://api-testnet.qore.host";

export async function faucetAccount(path = FAUCET_PATH) {
  const { mnemonic } = JSON.parse(readFileSync(path, "utf8")) as { mnemonic: string };
  const native = await deriveNativeAccount(mnemonic);
  return { native, pqc: derivePqcCanonical(native.address, mnemonic) };
}

export async function faucetBalanceUqor(address: string): Promise<bigint> {
  const res = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${address}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} reading the faucet balance`);
  const { balances } = (await res.json()) as { balances: { denom: string; amount: string }[] };
  return BigInt(balances.find((b) => b.denom === "uqor")?.amount ?? "0");
}

/** Send `uqor` to an address; resolves when the chain has the transfer in a block. */
export async function sendFrom(path: string, to: string, uqor: bigint): Promise<{ hash: string; height: number }> {
  const { native, pqc } = await faucetAccount(path);
  const tx = await createClient({ network: "testnet" }).connectTx(await directSignerFromPrivateKey(native.privateKey, "qor"), { pqcKeypair: pqc });
  try {
    await ensurePqcRegistered(tx, { pqcKeypair: pqc, rest: REST });
    const sent = await tx.bankSend(to, [{ denom: "uqor", amount: uqor.toString() }], { mode: "sync" });
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${sent.transactionHash}`, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const { tx_response: r } = (await res.json()) as { tx_response: { code: number; height: string; raw_log: string } };
        if (r.code !== 0) throw new Error(`the transfer failed: ${r.raw_log}`);
        return { hash: sent.transactionHash, height: Number(r.height) };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("the transfer was not in a block in time");
  } finally {
    tx.disconnect();
  }
}
