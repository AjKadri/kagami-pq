/**
 * Follows the log as an outside party would (the monitor and safeSeal both do): it acts only on entries that hash
 * to a tree head signed by the pinned log key. Because it keeps every earlier
 * leaf, a head that rewrote history cannot match.
 */
import { hexToBytes } from "@noble/hashes/utils.js";
import { entryLeafHash, type LogEntry } from "./entry.js";
import { rootHash } from "./merkle.js";
import { logIdOf, verifyTreeHead, type SignedTreeHead } from "./sth.js";

export interface LogSource {
  logKey(): Promise<Uint8Array>;
  treeHead(): Promise<SignedTreeHead>;
  entries(from: number, limit: number): Promise<{ index: number; entry: LogEntry }[]>;
}

/** The log could not be reached or did not answer in time: says nothing about whether it is honest. */
export class LogUnreachable extends Error {}

export function httpSource(base: string, timeoutMs = 10_000): LogSource & {
  treeHeadAt(size: number): Promise<SignedTreeHead>;
  consistency(first: number, second: number): Promise<string[]>;
} {
  const get = async (path: string) => {
    try {
      const res = await fetch(base + path, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new LogUnreachable(`log answered HTTP ${res.status} for ${path}`);
      return (await res.json()) as any;
    } catch (err) {
      throw err instanceof LogUnreachable ? err : new LogUnreachable((err as Error).message);
    }
  };
  return {
    logKey: async () => hexToBytes((await get("/v1/log-key")).publicKey),
    treeHead: () => get("/v1/sth"),
    treeHeadAt: (size) => get(`/v1/sth?size=${size}`),
    consistency: async (first, second) => (await get(`/v1/proof/consistency?first=${first}&second=${second}`)).proof,
    entries: async (from, limit) => (await get(`/v1/entries?from=${from}&limit=${limit}`)).entries,
  };
}

export class LogInconsistent extends Error {}

export class Follower {
  private leaves: Uint8Array[] = [];
  private publicKey?: Uint8Array;
  head?: SignedTreeHead;

  constructor(private readonly source: LogSource, private readonly logId: string) {}

  /** Every verified entry so far, in log order. */
  readonly entries: LogEntry[] = [];

  get size() {
    return this.leaves.length;
  }

  /** New verified entries since the last call. Throws, and accepts nothing, if the log does not check out. */
  async poll(): Promise<{ index: number; entry: LogEntry }[]> {
    if (!this.publicKey) {
      const key = await this.source.logKey();
      if (logIdOf(key) !== this.logId) throw new LogInconsistent(`log key ${logIdOf(key)} is not the pinned log ${this.logId}`);
      this.publicKey = key;
    }
    const sth = await this.source.treeHead();
    if (!verifyTreeHead(sth, this.publicKey)) throw new LogInconsistent("tree head signature does not verify");
    if (sth.treeSize < this.size) throw new LogInconsistent(`log shrank from ${this.size} to ${sth.treeSize}`);

    const fresh: { index: number; entry: LogEntry }[] = [];
    const leaves = [...this.leaves];
    while (leaves.length < sth.treeSize) {
      const page = await this.source.entries(leaves.length, Math.min(1000, sth.treeSize - leaves.length));
      if (page.length === 0) throw new LogInconsistent("log serves fewer entries than it signed");
      for (const item of page) {
        fresh.push({ index: leaves.length, entry: item.entry });
        leaves.push(entryLeafHash(item.entry));
      }
    }
    // Recomputing over unchanged sizes is skipped only when nothing could differ.
    const unchanged = fresh.length === 0 && this.head?.treeSize === sth.treeSize && this.head.rootHash === sth.rootHash;
    if (!unchanged && rootHash(leaves) !== sth.rootHash) throw new LogInconsistent(`entries do not match the signed root at size ${sth.treeSize}`);
    this.leaves = leaves;
    this.entries.push(...fresh.map((f) => f.entry));
    this.head = sth;
    return fresh;
  }
}
