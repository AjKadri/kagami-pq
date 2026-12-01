/**
 * What the site and /health say about anchoring. The latest head and the
 * transaction's receipt are read from the chain here, not taken from our files.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface AnchorOptions {
  contract: string;
  evmRpc: string;
  /** Where the anchor job writes status.json and anchors.json. */
  dir: string;
}

interface RunStatus { at: string; ok: boolean; note?: string; error?: string; operatorBalanceQor?: number }

const readJson = async <T>(path: string): Promise<T | undefined> => {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return undefined;
  }
};

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error || body.result === undefined) throw new Error(body.error?.message ?? `no result for ${method}`);
  return body.result;
}

/** `latest()` on KeyLogAnchor: (treeSize, anchoredAtBlock, rootHash, sthSigHash). */
const LATEST = "0x52bfe789";

export async function anchorReport(options: AnchorOptions) {
  const [lastRun, record] = await Promise.all([
    readJson<RunStatus>(join(options.dir, "status.json")),
    readJson<{ anchors: { treeSize: number; tx: string }[] }>(join(options.dir, "anchors.json")),
  ]);
  const base = { contract: options.contract, lastRun: lastRun ?? null };
  try {
    const data = (await rpc<string>(options.evmRpc, "eth_call", [{ to: options.contract, data: LATEST }, "latest"])).slice(2);
    if (data.length !== 256) throw new Error("the contract did not answer with an anchor");
    const word = (i: number) => data.slice(i * 64, (i + 1) * 64);
    const treeSize = Number(BigInt(`0x${word(0)}`));
    const block = Number(BigInt(`0x${word(1)}`));
    const header = await rpc<{ timestamp: string } | null>(options.evmRpc, "eth_getBlockByNumber", [`0x${block.toString(16)}`, false]).catch(() => null);
    const tx = record?.anchors.findLast((a) => a.treeSize === treeSize)?.tx;
    const receipt = tx ? await rpc<{ status: string } | null>(options.evmRpc, "eth_getTransactionReceipt", [tx]).catch(() => null) : null;
    return {
      ...base,
      latest: {
        treeSize, block, rootHash: word(2),
        time: header ? new Date(Number(BigInt(header.timestamp)) * 1000).toISOString() : null,
        tx: tx ?? null,
        receiptStatus: receipt ? (receipt.status === "0x1" ? "success" : "reverted") : null,
      },
    };
  } catch (err) {
    return { ...base, latest: null, error: (err as Error).message };
  }
}

export async function anchorHealth(dir: string) {
  const run = await readJson<RunStatus>(join(dir, "status.json"));
  if (!run) return { summary: "last anchor: none run on this server yet" };
  const balance = run.operatorBalanceQor;
  return {
    summary: `last anchor: ${run.at} (${run.ok ? "ok" : "failed"})`,
    note: run.ok ? run.note : run.error,
    operatorBalanceQor: balance,
    // One anchor costs about 0.07 QOR; the operator should never hold more than about 5.
    operatorNeedsTopUp: balance !== undefined && balance < 0.3,
    operatorOverCap: balance !== undefined && balance > 5,
  };
}
