import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { testnet } from "./chain.js";
import { createFaucetService } from "./faucet-service.js";
import { faucetAccount, faucetBalanceUqor, FAUCET_PATH, sendFrom } from "./faucet.js";
import { createRelay } from "./server.js";

const killFile = process.env.RELAY_KILL_FILE ?? fileURLToPath(new URL("../../../data/relay-disabled", import.meta.url));
const port = Number(process.env.RELAY_PORT ?? 8789);

// The faucet exists only where its phrase file does. 0.20 QOR per identity, two per visitor per hour, never below a 1 QOR floor.
const faucet = existsSync(FAUCET_PATH)
  ? createFaucetService({
      faucet: {
        address: (await faucetAccount()).native.address,
        balanceUqor: async () => faucetBalanceUqor((await faucetAccount()).native.address),
        send: (to, uqor) => sendFrom(FAUCET_PATH, to, uqor),
      },
      amountUqor: BigInt(process.env.FAUCET_UQOR ?? 200_000),
      floorUqor: BigInt(process.env.FAUCET_FLOOR_UQOR ?? 1_000_000),
      perClientPerHour: Number(process.env.FAUCET_PER_HOUR ?? 2),
      perDay: Number(process.env.FAUCET_PER_DAY ?? 30),
      statePath: process.env.FAUCET_STATE ?? fileURLToPath(new URL("../../../data/faucet-funded.json", import.meta.url)),
    })
  : undefined;

createRelay(testnet, {
  faucet,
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
