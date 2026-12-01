/** Read-only HTTP API over the log. Everything it returns can be checked by the client. */
import { createServer, type ServerResponse } from "node:http";
import { logIdOf } from "kagami-pq";
import type { Indexer } from "./indexer.js";
import type { LogStore } from "./store.js";

export function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export function createLogServer(store: LogStore, indexer: Indexer, publicKey: Uint8Array) {
  return createServer((req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://log");
      const int = (name: string, fallback?: number) => {
        const raw = url.searchParams.get(name);
        const n = raw === null ? fallback : Number(raw);
        if (n === undefined || !Number.isSafeInteger(n) || n < 0) throw new RangeError(`missing or bad "${name}"`);
        return n;
      };
      if (req.method !== "GET") return send(res, 405, { error: "read only" });
      const path = url.pathname;
      if (path === "/v1/log-key") return send(res, 200, { logId: logIdOf(publicKey), algorithm: "ML-DSA-87", publicKey: Buffer.from(publicKey).toString("hex") });
      if (path === "/v1/health") {
        return send(res, 200, {
          ok: indexer.connected && indexer.lag <= 5, connected: indexer.connected, head: indexer.head,
          indexedHeight: indexer.indexedHeight, lag: indexer.lag, treeSize: store.size, lastError: indexer.lastError,
        });
      }
      if (path === "/v1/sth") return send(res, 200, store.head(indexer.indexedHeight));
      if (path === "/v1/entries") {
        const from = int("from", 0);
        const limit = Math.min(int("limit", 100), 1000);
        return send(res, 200, { treeSize: store.size, entries: store.entries.slice(from, from + limit).map((entry, i) => ({ index: from + i, entry })) });
      }
      if (path === "/v1/proof/inclusion") {
        const index = int("index");
        const size = int("size", store.size);
        return send(res, 200, { index, size, entry: store.entries[index], proof: store.inclusion(index, size) });
      }
      if (path === "/v1/proof/consistency") {
        const first = int("first");
        const second = int("second", store.size);
        return send(res, 200, { first, second, proof: store.consistency(first, second) });
      }
      const address = /^\/v1\/address\/(qor1[0-9a-z]{38,90})$/.exec(path)?.[1];
      if (address) {
        const entries = store.entries.flatMap((entry, index) => (entry.address === address ? [{ index, entry }] : []));
        return send(res, 200, { address, treeSize: store.size, head: indexer.head, indexedHeight: indexer.indexedHeight, lag: indexer.lag, entries });
      }
      return send(res, 404, { error: "not found" });
    } catch (err) {
      return send(res, err instanceof RangeError ? 400 : 500, { error: (err as Error).message });
    }
  });
}
