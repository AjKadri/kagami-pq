import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { testnet } from "./chain.js";
import { createRelay } from "./server.js";

const killFile = process.env.RELAY_KILL_FILE ?? fileURLToPath(new URL("../../../data/relay-disabled", import.meta.url));
const port = Number(process.env.RELAY_PORT ?? 8789);

createRelay(testnet, {
  disabled: () => process.env.DEMO_DISABLED === "1" || existsSync(killFile),
  perClientPerHour: Number(process.env.RELAY_PER_HOUR ?? 20),
  perDay: Number(process.env.RELAY_PER_DAY ?? 300),
}).listen(port, process.env.RELAY_HOST ?? "127.0.0.1", () => console.log(`demo relay on :${port}; kill switch: touch ${killFile}`));
