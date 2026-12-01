/** Read access to the chain, with backoff: the public endpoints are rate limited per IP. */
export const RPC = process.env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host";
export const REST = process.env.QORE_REST_URL ?? "https://api-testnet.qore.host";
export const WS = process.env.QORE_WS_URL ?? `${RPC.replace(/^http/, "ws")}/websocket`;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function getJson<T = any>(url: string, headers: Record<string, string> = {}, tries = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      if (res.ok) return (await res.json()) as T;
      const error = new Error(`HTTP ${res.status} ${url}: ${(await res.text()).slice(0, 200)}`);
      if (res.status < 500 && res.status !== 429) throw Object.assign(error, { final: true });
      throw error;
    } catch (err) {
      if ((err as { final?: boolean }).final || attempt >= tries - 1) throw err;
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
    }
  }
}

export async function headHeight(): Promise<number> {
  const { result } = await getJson(`${RPC}/status`);
  return Number(result.sync_info.latest_block_height);
}

export interface TxRecord {
  height: number;
  txIndex: number;
  hash: string;
  /** Base64 TxRaw. */
  tx: string;
  code: number;
  events: { type: string; attributes: { key: string; value: string }[] }[];
}

export async function searchTxs(query: string): Promise<TxRecord[]> {
  const out: TxRecord[] = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ query: `"${query}"`, per_page: "100", page: String(page), order_by: '"asc"' });
    const { result, error } = await getJson(`${RPC}/tx_search?${params}`);
    if (error) throw new Error(`tx_search failed: ${JSON.stringify(error)}`);
    for (const t of result.txs) {
      out.push({ height: Number(t.height), txIndex: t.index, hash: t.hash, tx: t.tx, code: t.tx_result.code ?? 0, events: t.tx_result.events ?? [] });
    }
    if (out.length >= Number(result.total_count) || result.txs.length === 0) return out;
  }
}
