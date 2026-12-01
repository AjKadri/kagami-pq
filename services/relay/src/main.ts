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
  autoResetMs: Number(process.env.RELAY_AUTO_RESET_MIN ?? 15) * 60_000,
  clientOf: (req) => {
    // Set by our gateway; trust it only from this machine.
    const peer = req.socket.remoteAddress ?? "?";
    const local = peer === "::1" || peer.startsWith("127.") || peer.startsWith("::ffff:127.");
    return (local && String(req.headers["x-forwarded-for"] ?? "")) || peer;
  },
  balances: async () =>
    Object.fromEntries(await Promise.all((["dana", "ade", "bea", "cole", "mallory"] as const).map(async (who) => [who, Number(await testnet.balanceUqor(who)) / 1e6]))),
}).listen(port, process.env.RELAY_HOST ?? "127.0.0.1", () => console.log(`demo relay on :${port}; kill switch: touch ${killFile}`));
