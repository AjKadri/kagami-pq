/**
 * R4 in the browser: the anchored heads come straight from the contract on the
 * public EVM endpoint, not from our server, and the log is checked against them.
 */
import { checkAnchors, httpSource, TESTNET_ANCHOR, TESTNET_LOG_ID, type Anchor } from "kagami-pq";

const EVM_RPC = "https://evm-testnet.qore.host";
// Selectors of count() and headAt(uint256) on KeyLogAnchor.
const COUNT = "0x06661abd";
const HEAD_AT = "0xc1742a8c";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(EVM_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error || body.result === undefined) throw new Error(body.error?.message ?? `no answer to ${method}`);
  return body.result;
}
const call = (data: string) => rpc<string>("eth_call", [{ to: TESTNET_ANCHOR.contract, data }, "latest"]);

export async function runR4() {
  const count = Number(BigInt(await call(COUNT)));
  const heads: (Anchor & { block: number })[] = [];
  for (let i = 0; i < count; i++) {
    const data = (await call(HEAD_AT + i.toString(16).padStart(64, "0"))).slice(2);
    const word = (n: number) => data.slice(n * 64, (n + 1) * 64);
    heads.push({ treeSize: Number(BigInt(`0x${word(0)}`)), block: Number(BigInt(`0x${word(1)}`)), rootHash: word(2), sthSigHash: word(3) });
  }
  const report = await checkAnchors(httpSource("/log"), TESTNET_LOG_ID, heads);
  const latest = heads.at(-1);
  const block = latest && (await rpc<{ timestamp: string }>("eth_getBlockByNumber", [`0x${latest.block.toString(16)}`, false]));
  return { report, heads, contract: TESTNET_ANCHOR.contract, latestTime: block ? new Date(Number(BigInt(block.timestamp)) * 1000) : null };
}
