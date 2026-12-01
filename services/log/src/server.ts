/**
 * HTTP API over the log. Everything it returns can be checked by the client. The
 * only write is a recipient card, which must verify against the chain.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { logIdOf } from "kagami-pq";
import { verifyCard } from "./cards.js";
import type { Indexer } from "./indexer.js";
import type { LogStore } from "./store.js";

export function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 32_768): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new RangeError("body too large");
  }
  return body;
}

/** At most `max` card submissions per client per minute: each one costs chain queries. */
function limiter(max: number) {
  const hits = new Map<string, number[]>();
  return (who: string) => {
    const now = Date.now();
    const recent = (hits.get(who) ?? []).filter((t) => now - t < 60_000);
    hits.set(who, recent);
    if (recent.length >= max) return false;
    recent.push(now);
    return true;
  };
}

export function createLogServer(store: LogStore, indexer: Indexer, publicKey: Uint8Array) {
  const allowCard = limiter(20);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://log");
      const int = (name: string, fallback?: number) => {
        const raw = url.searchParams.get(name);
        const n = raw === null ? fallback : Number(raw);
        if (n === undefined || !Number.isSafeInteger(n) || n < 0) throw new RangeError(`missing or bad "${name}"`);
        return n;
      };
      const path = url.pathname;
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST" });
        return res.end();
      }
      if (req.method === "POST" && path === "/v1/cards") {
        // The header is set by our gateway; trust it only from this machine.
        const peer = req.socket.remoteAddress ?? "?";
        const local = peer === "::1" || peer.startsWith("127.") || peer.startsWith("::ffff:127.");
        if (!allowCard((local && String(req.headers["x-forwarded-for"] ?? "")) || peer)) return send(res, 429, { error: "too many cards, try again in a minute" });
        let card;
        try {
          card = JSON.parse(await readBody(req));
        } catch {
          throw new RangeError("body is not a JSON card");
        }
        const entry = await verifyCard(card, indexer.head);
        const added = await indexer.addCard(entry);
        return send(res, added.length ? 201 : 200, { logged: added.length > 0, index: added[0]?.index, kemKeySha3: entry.kemKeySha3 });
      }
      if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });
      if (path === "/v1/log-key") return send(res, 200, { logId: logIdOf(publicKey), algorithm: "ML-DSA-87", publicKey: Buffer.from(publicKey).toString("hex") });
      if (path === "/v1/health") {
        return send(res, 200, {
          ok: indexer.connected && indexer.lag <= 5, connected: indexer.connected, head: indexer.head,
          indexedHeight: indexer.indexedHeight, lag: indexer.lag, treeSize: store.size, lastError: indexer.lastError,
          keyRegistrations: store.keyRegistrations, keyAddresses: store.keyAddresses.size,
        });
      }
      if (path === "/v1/sth") {
        if (!url.searchParams.has("size")) return send(res, 200, store.head(indexer.indexedHeight));
        const stored = store.storedHead(int("size"));
        return stored ? send(res, 200, stored) : send(res, 404, { error: "no head was stored at that size" });
      }
      if (path === "/v1/recent") return send(res, 200, { registrations: store.recentRegistrations(Math.min(int("limit", 20), 50)) });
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
