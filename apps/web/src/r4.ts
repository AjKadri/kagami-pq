/**
 * R4 in the browser: the anchored heads come straight from the contract on the
 * public EVM endpoint, not from our server, and the log is checked against them.
 */
import { checkAnchors, httpSource, LogUnreachable, TESTNET_ANCHOR, TESTNET_LOG_ID, type Anchor, type CheckableLog } from "kagami-pq";
import { COPY } from "./copy.js";

/** The log is a few hundred kilobytes and grows; give a slow connection time. */
export const R4_TIMEOUT_MS = 30_000;

const EVM_RPC = "https://evm-testnet.qore.host";
// Selectors of count() and headAt(uint256) on KeyLogAnchor.
const COUNT = "0x06661abd";
const HEAD_AT = "0xc1742a8c";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let body: { result?: T; error?: { message: string } };
  try {
    const res = await fetch(EVM_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(R4_TIMEOUT_MS) });
    body = (await res.json()) as typeof body;
  } catch (err) {
    throw new LogUnreachable((err as Error).message);
  }
  if (body.error || body.result === undefined) throw new Error(body.error?.message ?? `no answer to ${method}`);
  return body.result;
}
const call = (data: string) => rpc<string>("eth_call", [{ to: TESTNET_ANCHOR.contract, data }, "latest"]);

/** What to tell the person when R4 could not run for lack of a connection, or null for any other error. */
export const unreachableMessage = (err: unknown): string | null => (err instanceof LogUnreachable ? COPY.anchor.slow : null);

export async function runR4(log: CheckableLog = httpSource("/log", R4_TIMEOUT_MS)) {
  const count = Number(BigInt(await call(COUNT)));
  const heads: (Anchor & { block: number })[] = [];
  for (let i = 0; i < count; i++) {
    const data = (await call(HEAD_AT + i.toString(16).padStart(64, "0"))).slice(2);
    const word = (n: number) => data.slice(n * 64, (n + 1) * 64);
    heads.push({ treeSize: Number(BigInt(`0x${word(0)}`)), block: Number(BigInt(`0x${word(1)}`)), rootHash: word(2), sthSigHash: word(3) });
  }
  const report = await checkAnchors(log, TESTNET_LOG_ID, heads);
  // A download that did not finish proves nothing about the log, so it is never reported as a mismatch.
  if (report.unreachable) throw new LogUnreachable(report.failures.join("; "));
  const latest = heads.at(-1);
  const block = latest && (await rpc<{ timestamp: string }>("eth_getBlockByNumber", [`0x${latest.block.toString(16)}`, false]));
  return { report, heads, contract: TESTNET_ANCHOR.contract, latestTime: block ? new Date(Number(BigInt(block.timestamp)) * 1000) : null };
}
