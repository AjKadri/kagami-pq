/** Create missing testnet accounts; afterwards only print public addresses. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { generateMnemonic } from "@qorechain/sdk";
import { loadAccount, loadOperator, NAMES, SECRETS_PATH } from "./lib/accounts.js";

// Only ever adds missing accounts: an existing mnemonic is never replaced.
const have: Record<string, string> = existsSync(SECRETS_PATH) ? JSON.parse(readFileSync(SECRETS_PATH, "utf8")) : {};
const missing = NAMES.filter((n) => !have[n]);
if (missing.length) {
  mkdirSync(dirname(SECRETS_PATH), { recursive: true, mode: 0o700 });
  for (const n of missing) have[n] = generateMnemonic();
  writeFileSync(SECRETS_PATH, JSON.stringify(have, null, 2), { mode: 0o600 });
  console.log(`created accounts for: ${missing.join(", ")}`);
}
for (const name of NAMES) {
  if (name === "operator") {
    const o = await loadOperator();
    console.log(`${name.padEnd(9)} ${o.cosmos}  (evm ${o.evm})`);
  } else {
    console.log(`${name.padEnd(9)} ${(await loadAccount(name)).native.address}`);
  }
}
