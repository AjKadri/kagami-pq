import { fileURLToPath } from "node:url";
import { TESTNET_ANCHOR } from "kagami-pq";
import { createGateway } from "./gateway.js";

const env = process.env;
const port = Number(env.PORT ?? 8080);

createGateway({
  webRoot: env.WEB_ROOT ?? fileURLToPath(new URL("../../../apps/web/dist", import.meta.url)),
  rest: env.QORE_REST_URL ?? "https://api-testnet.qore.host",
  rpc: env.QORE_RPC_URL ?? "https://rpc-testnet.qore.host",
  log: env.LOG_URL ?? "http://127.0.0.1:8787",
  monitor: env.MONITOR_URL ?? "http://127.0.0.1:8788",
  relay: env.RELAY_URL ?? "http://127.0.0.1:8789",
  anchor: {
    contract: TESTNET_ANCHOR.contract,
    evmRpc: env.QORE_EVM_RPC_URL ?? "https://evm-testnet.qore.host",
    dir: env.ANCHOR_DIR ?? fileURLToPath(new URL("../../../data/anchor", import.meta.url)),
  },
}).listen(port, env.HOST ?? "127.0.0.1", () => console.log(`gateway on :${port}`));
