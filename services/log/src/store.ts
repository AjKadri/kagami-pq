/** The append-only log: entries on disk, the Merkle tree in memory, signed tree heads. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from "node:fs";
import { join } from "node:path";
import {
  consistencyProof, entryLeafHash, inclusionProof, logIdOf, rootHash, signTreeHead, verifyTreeHead,
  type LogEntry, type SignedTreeHead,
} from "kagami-pq";
import type { KeyPair } from "@qorechain/pqc";

/** One entry per chain event, and one per card for a given key: the same card cannot be logged twice. */
const idOf = (e: LogEntry) =>
  e.kind === "card" ? `card:${e.address}:${e.kemKeySha3}:${e.card.x25519PublicKey}` : `${e.txHash}:${e.eventIndex}`;

/** Parse a JSON-lines file, dropping a final line cut short by a crash. */
function readLines<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const end = text.lastIndexOf("\n") + 1;
  if (end < text.length) truncateSync(path, Buffer.byteLength(text.slice(0, end)));
  return text.slice(0, end).split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

export class LogStore {
  readonly entries: LogEntry[] = [];
  private readonly leaves: Uint8Array[] = [];
  private readonly ids = new Set<string>();
  /** Counted as entries arrive, for the public figures on the site. */
  keyRegistrations = 0;
  readonly keyAddresses = new Set<string>();
  private signed?: SignedTreeHead;
  /** The first head stored for each tree size: the one an anchor commits to. */
  private readonly bySize = new Map<number, SignedTreeHead>();
  private readonly entriesPath: string;
  private readonly sthPath: string;

  /** Rebuilds from disk and refuses to start if the result disagrees with any signed head. */
  constructor(dir: string, private readonly key: KeyPair) {
    mkdirSync(dir, { recursive: true });
    this.entriesPath = join(dir, "entries.jsonl");
    this.sthPath = join(dir, "sth.jsonl");
    for (const entry of readLines<LogEntry>(this.entriesPath)) this.remember(entry);
    for (const sth of readLines<SignedTreeHead>(this.sthPath)) {
      if (!verifyTreeHead(sth, key.publicKey)) throw new Error(`stored tree head of size ${sth.treeSize} is not signed by this log key`);
      if (sth.treeSize > this.leaves.length || rootHash(this.leaves, sth.treeSize) !== sth.rootHash) {
        throw new Error(`entries on disk do not match the signed tree head of size ${sth.treeSize}: refusing to start`);
      }
      this.signed = sth;
      this.keep(sth);
    }
  }

  private keep(sth: SignedTreeHead) {
    if (!this.bySize.has(sth.treeSize)) this.bySize.set(sth.treeSize, sth);
  }

  storedHead(size: number): SignedTreeHead | undefined {
    return this.bySize.get(size);
  }

  get size() {
    return this.leaves.length;
  }

  private remember(entry: LogEntry) {
    this.entries.push(entry);
    this.leaves.push(entryLeafHash(entry));
    this.ids.add(idOf(entry));
    if (entry.kind === "kem-register") {
      this.keyRegistrations++;
      this.keyAddresses.add(entry.address);
    }
  }

  /** The latest registration of each of the most recently active addresses, newest first, without the heavy fields. */
  recentRegistrations(limit: number) {
    const found: { index: number; address: string; height: number; txHash: string }[] = [];
    const listed = new Set<string>();
    for (let index = this.entries.length - 1; index >= 0 && found.length < limit; index--) {
      const e = this.entries[index]!;
      if (e.kind !== "kem-register" || listed.has(e.address)) continue;
      // One busy account must not crowd everyone else out.
      listed.add(e.address);
      found.push({ index, address: e.address, height: e.height, txHash: e.txHash });
    }
    return found;
  }

  has(entry: LogEntry) {
    return this.ids.has(idOf(entry));
  }

  /** Append new entries (duplicates are ignored) and sign the resulting tree. */
  append(batch: LogEntry[], indexedHeight: number): { index: number; entry: LogEntry }[] {
    const added: { index: number; entry: LogEntry }[] = [];
    for (const entry of batch) {
      if (this.has(entry)) continue;
      appendFileSync(this.entriesPath, JSON.stringify(entry) + "\n");
      added.push({ index: this.size, entry });
      this.remember(entry);
    }
    if (added.length || !this.signed) this.persistHead(indexedHeight);
    return added;
  }

  private sign(indexedHeight: number): SignedTreeHead {
    return signTreeHead(
      { v: 1, logId: logIdOf(this.key.publicKey), treeSize: this.size, rootHash: rootHash(this.leaves), timestamp: Date.now(), indexedHeight },
      this.key.secretKey,
    );
  }

  private persistHead(indexedHeight: number) {
    this.signed = this.sign(Math.max(indexedHeight, this.signed?.indexedHeight ?? 0));
    appendFileSync(this.sthPath, JSON.stringify(this.signed) + "\n");
    this.keep(this.signed);
  }

  /** The current head, re-signed (not persisted) when the indexed height has moved on, so clients can judge freshness. */
  head(indexedHeight: number): SignedTreeHead {
    if (!this.signed) this.persistHead(indexedHeight);
    const signed = this.signed!;
    return indexedHeight > signed.indexedHeight || Date.now() - signed.timestamp > 10_000
      ? (this.signed = this.sign(Math.max(indexedHeight, signed.indexedHeight)))
      : signed;
  }

  inclusion(index: number, size: number) {
    return inclusionProof(this.leaves, index, size);
  }

  consistency(first: number, second: number) {
    return consistencyProof(this.leaves, first, second);
  }
}
