/** The monitor: follows the verified log, raises alerts, serves them over HTTP and SSE. */
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TESTNET_LOG_ID } from "kagami-pq";
import { AlertBook, type Alert } from "./alerts.js";
import { Follower, httpSource, LogInconsistent } from "./follower.js";

const LOG_URL = process.env.LOG_URL ?? "http://127.0.0.1:8787";
const RPC = process.env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host";
const PORT = Number(process.env.MONITOR_PORT ?? 8788);
const HOLD_MS = Number(process.env.HOLD_SECONDS ?? 300) * 1000;
const POLL_MS = Number(process.env.POLL_MS ?? 250);
const dir = process.env.MONITOR_DATA_DIR ?? fileURLToPath(new URL("../../../data/monitor", import.meta.url));
mkdirSync(dir, { recursive: true });

async function blockTime(height: number): Promise<number> {
  const res = await fetch(`${RPC}/header?height=${height}`, { signal: AbortSignal.timeout(5000) });
  const time = Date.parse(((await res.json()) as any).result.header.time);
  if (!Number.isFinite(time)) throw new Error("no block time");
  return time;
}

const book = new AlertBook(HOLD_MS, blockTime);
const follower = new Follower(httpSource(LOG_URL), process.env.LOG_ID ?? TESTNET_LOG_ID);
let loaded = false;
let problem: string | null = "starting";
/** Set once the log has been caught misbehaving; stays set until an operator restarts. */
let inconsistent: string | null = null;

book.subscribe((a) => {
  console.log(`ALERT ${a.rule} ${a.address} height ${a.height} ${a.txHash}`);
  appendFileSync(join(dir, "alerts.jsonl"), JSON.stringify(a) + "\n");
});

async function tick() {
  try {
    const fresh = await follower.poll();
    for (const { index, entry } of fresh) await book.add(index, entry, loaded);
    if (!loaded) console.log(`loaded ${follower.size} verified entries, ${book.alerts.length} historical alerts`);
    loaded = true;
    problem = null;
  } catch (err) {
    problem = (err as Error).message;
    if (err instanceof LogInconsistent && inconsistent !== problem) {
      inconsistent = problem;
      console.error("LOG INCONSISTENT:", problem);
      appendFileSync(join(dir, "alerts.jsonl"), JSON.stringify({ rule: "R4", message: problem, at: Date.now() }) + "\n");
    }
  }
  setTimeout(tick, problem ? 2000 : POLL_MS);
}

const feeds = new Set<ServerResponse>();
const headers = { "access-control-allow-origin": "*", "cache-control": "no-store" };
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { ...headers, "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://monitor");
  const address = url.searchParams.get("address");
  const wanted = (a: Alert) => !address || a.address === address || a.firstHolder === address;

  if (url.pathname === "/v1/health") {
    return json(res, 200, { ok: !problem && !inconsistent, problem, inconsistent, entries: follower.size, indexedHeight: follower.head?.indexedHeight ?? 0, holdSeconds: HOLD_MS / 1000 });
  }
  if (url.pathname === "/v1/alerts") {
    const limit = Math.min(Number(url.searchParams.get("limit")) || 100, 1000);
    return json(res, 200, { alerts: book.alerts.filter(wanted).slice(-limit).reverse() });
  }
  const who = /^\/v1\/status\/(qor1[0-9a-z]{38,90})$/.exec(url.pathname)?.[1];
  if (who) {
    // Never answer "all clear" from a log we have not verified up to date.
    if (!loaded || problem || inconsistent) return json(res, 503, { error: inconsistent ?? problem ?? "loading" });
    return json(res, 200, await book.status(who));
  }
  if (url.pathname === "/v1/feed") {
    res.writeHead(200, { ...headers, "content-type": "text/event-stream", "x-accel-buffering": "no" });
    res.write(`: connected\n\n`);
    feeds.add(res);
    const unsubscribe = book.subscribe((a) => wanted(a) && res.write(`id: ${a.id}\nevent: alert\ndata: ${JSON.stringify(a)}\n\n`));
    req.on("close", () => {
      unsubscribe();
      feeds.delete(res);
    });
    return;
  }
  json(res, 404, { error: "not found" });
}).listen(PORT, process.env.MONITOR_HOST ?? "127.0.0.1", () => console.log(`monitor listening on :${PORT}, hold ${HOLD_MS / 1000}s`));

setInterval(() => feeds.forEach((r) => r.write(`: ping\n\n`)), 20_000).unref();
void tick();
