/**
 * Follows KEM key events. A WebSocket subscription delivers them as blocks
 * commit; tx_search backfills history and fills any gap after a disconnect.
 */
import { createHash } from "node:crypto";
import { chainOrder, isKemEntry, type KemEntry, type LogEntry } from "kagami-pq";
import { headHeight, searchTxs, sleep, WS, type TxRecord } from "./chain.js";
import { entriesFromTx } from "./events.js";
import type { LogStore } from "./store.js";

const EVENT_QUERIES = ["pqc_kem_key_registered.address EXISTS", "pqc_kem_key_removed.address EXISTS"];
/** Re-read this many blocks on every catch-up: the node's tx index can trail the head. */
const OVERLAP = 10;

export type Appended = { index: number; entry: LogEntry; headAtAppend: number; backfill: boolean };

export class Indexer {
  /** Latest block announced by the node. */
  head = 0;
  /** Every KEM event up to this height is in the log. */
  indexedHeight = 0;
  connected = false;
  lastError: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners: ((a: Appended) => void)[] = [];
  private socket?: WebSocket;
  private stopped = false;
  private ready = false;
  private lastMessage = 0;
  private timer?: NodeJS.Timeout;

  constructor(private readonly store: LogStore) {
    for (const e of store.entries.filter(isKemEntry)) this.indexedHeight = Math.max(this.indexedHeight, e.height);
  }

  onAppend(listener: (a: Appended) => void) {
    this.listeners.push(listener);
  }

  get lag() {
    return Math.max(0, this.head - this.indexedHeight);
  }

  /** Append a verified card, in the same queue as chain events. */
  addCard(entry: LogEntry) {
    return this.serial(async () => this.publish(this.store.append([entry], this.indexedHeight), false));
  }

  private publish(added: { index: number; entry: LogEntry }[], backfill: boolean) {
    for (const a of added) for (const l of this.listeners) l({ ...a, headAtAppend: this.head, backfill });
    return added;
  }

  /** All writes go through one chain, so the log order is never racy. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch((err) => {
      this.lastError = (err as Error).message;
      console.error("indexer:", this.lastError);
    });
    return next;
  }

  private async ingest(txs: TxRecord[], through: number, backfill: boolean) {
    const found: KemEntry[] = [];
    for (const t of txs) found.push(...(await entriesFromTx(t)));
    const fresh = found.filter((e) => !this.store.has(e)).sort(chainOrder);
    const added = this.store.append(fresh, through);
    this.indexedHeight = Math.max(this.indexedHeight, through);
    this.publish(added, backfill);
  }

  /** Read everything between the last indexed height and the current head. */
  catchUp(backfill = false) {
    return this.serial(async () => {
      const head = await headHeight();
      this.head = Math.max(this.head, head);
      const from = Math.max(0, this.indexedHeight - OVERLAP);
      const range = from > 0 ? `tx.height > ${from} AND ` : "";
      const txs = new Map<string, TxRecord>();
      for (const q of EVENT_QUERIES) for (const t of await searchTxs(range + q)) txs.set(t.hash, t);
      await this.ingest([...txs.values()], head - 1, backfill);
      this.lastError = null;
    });
  }

  private connect() {
    const socket = new WebSocket(WS);
    this.socket = socket;
    socket.onopen = () => {
      this.connected = true;
      this.lastMessage = Date.now();
      const queries = ["tm.event='NewBlockHeader'", ...EVENT_QUERIES.map((q) => `tm.event='Tx' AND ${q}`)];
      queries.forEach((query, i) => socket.send(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "subscribe", params: { query } })));
      // Fill whatever was missed while not subscribed.
      if (this.ready) void this.catchUp().catch(() => {});
    };
    socket.onmessage = (message) => {
      this.lastMessage = Date.now();
      const { result, error } = JSON.parse(String(message.data));
      if (error) return void (this.lastError = `subscription refused: ${JSON.stringify(error)}`);
      const value = result?.data?.value;
      if (value?.header) {
        const height = Number(value.header.height);
        this.head = Math.max(this.head, height);
        // Tx events of a block follow its header, so only the previous block is certainly done.
        // This runs through the queue so it cannot overtake an event still being written.
        if (this.ready) void this.serial(async () => void (this.indexedHeight = Math.max(this.indexedHeight, height - 1))).catch(() => {});
      } else if (value?.TxResult) {
        const { height, index, tx, result: txResult } = value.TxResult;
        const record: TxRecord = {
          height: Number(height), txIndex: index ?? 0, tx, code: txResult.code ?? 0, events: txResult.events ?? [],
          hash: createHash("sha256").update(Buffer.from(tx, "base64")).digest("hex").toUpperCase(),
        };
        // Queued behind the backfill, so history is always appended first.
        void this.serial(() => this.ingest([record], record.height - 1, false)).catch(() => {});
      }
    };
    socket.onclose = () => {
      this.connected = false;
      if (!this.stopped) setTimeout(() => this.connect(), 2000);
    };
    socket.onerror = () => socket.close();
  }

  async start() {
    // Backfill first; the live subscription starts right behind it.
    for (let wait = 2000; !this.ready && !this.stopped; wait = Math.min(wait * 2, 60_000)) {
      try {
        await this.catchUp(true);
        this.ready = true;
      } catch {
        await sleep(wait);
      }
    }
    if (this.stopped) return;
    this.connect();
    this.timer = setInterval(() => {
      // A silent socket is a dead socket: blocks arrive every second or so.
      if (this.connected && Date.now() - this.lastMessage > 15_000) this.socket?.close();
      void this.catchUp().catch(() => {});
    }, 30_000);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.socket?.close();
  }
}
