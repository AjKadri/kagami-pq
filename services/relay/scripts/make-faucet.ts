/** Create the dedicated faucet account once. Prints only the public address; the phrase goes to .secrets/faucet.json (git-ignored). */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deriveNativeAccount, generateMnemonic } from "@qorechain/sdk";

const path = fileURLToPath(new URL("../../../.secrets/faucet.json", import.meta.url));
if (existsSync(path)) throw new Error(`${path} exists: not replacing a faucet phrase`);
mkdirSync(fileURLToPath(new URL("../../../.secrets", import.meta.url)), { recursive: true, mode: 0o700 });
const mnemonic = generateMnemonic();
writeFileSync(path, JSON.stringify({ mnemonic }, null, 2), { mode: 0o600 });
console.log("faucet address:", (await deriveNativeAccount(mnemonic)).address);
