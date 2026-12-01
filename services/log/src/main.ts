import { fileURLToPath } from "node:url";
import { logIdOf } from "kagami-pq";
import { Indexer } from "./indexer.js";
import { loadLogKey } from "./key.js";
import { createLogServer } from "./server.js";
import { LogStore } from "./store.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const key = loadLogKey(process.env.LOG_KEY_PATH ?? root(".secrets/log-key.json"));
const store = new LogStore(process.env.LOG_DATA_DIR ?? root("data/log"), key);
const indexer = new Indexer(store);
const port = Number(process.env.LOG_PORT ?? 8787);

indexer.onAppend(({ index, entry, headAtAppend, backfill }) => {
  if (backfill) return;
  const where = entry.kind === "card" ? "accepted" : `height ${entry.height} ${entry.txHash}`;
  console.log(`#${index} ${entry.kind} ${entry.address} ${where} (head ${headAtAppend})`);
});
createLogServer(store, indexer, key.publicKey).listen(port, process.env.LOG_HOST ?? "127.0.0.1", () =>
  console.log(`log ${logIdOf(key.publicKey).slice(0, 16)} listening on :${port}, ${store.size} stored entries`),
);
await indexer.start();
console.log(`caught up: ${store.size} entries through height ${indexer.indexedHeight}`);
