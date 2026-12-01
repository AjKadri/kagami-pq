/** Create fresh testnet accounts once; afterwards only print public addresses. */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { generateMnemonic } from "@qorechain/sdk";
import { loadAccount, loadOperator, NAMES, SECRETS_PATH } from "./lib/accounts.js";

if (!existsSync(SECRETS_PATH)) {
  mkdirSync(dirname(SECRETS_PATH), { recursive: true, mode: 0o700 });
  const fresh = Object.fromEntries(NAMES.map((n) => [n, generateMnemonic()]));
  writeFileSync(SECRETS_PATH, JSON.stringify(fresh, null, 2), { mode: 0o600, flag: "wx" });
  console.log("created new accounts in .secrets/accounts.json (git-ignored)");
}
for (const name of NAMES) {
  if (name === "operator") {
    const o = await loadOperator();
    console.log(`${name.padEnd(9)} ${o.cosmos}  (evm ${o.evm})`);
  } else {
    console.log(`${name.padEnd(9)} ${(await loadAccount(name)).native.address}`);
  }
}
