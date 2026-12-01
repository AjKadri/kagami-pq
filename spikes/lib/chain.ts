export const CHAIN_ID = "qorechain-diana";
export const RPC = "https://rpc-testnet.qore.host";
export const REST = "https://api-testnet.qore.host";
export const EVM_RPC = "https://evm-testnet.qore.host";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET JSON with backoff: the public endpoints are rate limited per IP. */
export async function getJson<T = any>(url: string, tries = 6): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(url);
    if (res.ok) return (await res.json()) as T;
    if (i >= tries - 1 || (res.status < 500 && res.status !== 429)) {
      throw new Error(`HTTP ${res.status} ${url}: ${(await res.text()).slice(0, 300)}`);
    }
    await sleep(1000 * 2 ** i);
  }
}

export async function balanceUqor(address: string): Promise<bigint> {
  const { balances } = await getJson(`${REST}/cosmos/bank/v1beta1/balances/${address}`);
  return BigInt(balances.find((b: { denom: string }) => b.denom === "uqor")?.amount ?? "0");
}

/** Success means the tx is in a block with code 0, not merely that broadcast replied. */
export async function confirmTx(hash: string, tries = 20) {
  for (let i = 0; ; i++) {
    try {
      const { tx_response, tx } = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${hash}`, 1);
      return {
        code: tx_response.code as number,
        height: Number(tx_response.height),
        rawLog: tx_response.raw_log as string,
        feeUqor: tx.auth_info.fee.amount[0]?.amount as string,
        messageTypes: tx.body.messages.map((m: { "@type": string }) => m["@type"]) as string[],
        events: (tx_response.events as { type: string }[]).map((e) => e.type),
      };
    } catch (err) {
      if (i >= tries - 1) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
