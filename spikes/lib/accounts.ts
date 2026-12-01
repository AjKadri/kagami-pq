import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deriveEvmAccount, deriveNativeAccount, derivePqcCanonical, deriveUnifiedAccount } from "@qorechain/sdk";

export const NAMES = ["dana", "ade", "bea", "cole", "mallory", "operator"] as const;
export type Name = (typeof NAMES)[number];

export const SECRETS_PATH = process.env.ACCOUNTS_PATH ?? fileURLToPath(new URL("../../.secrets/accounts.json", import.meta.url));

export function readMnemonics(): Record<Name, string> {
  return JSON.parse(readFileSync(SECRETS_PATH, "utf8"));
}

/** Personas: native (Cosmos-path) accounts, which is all KEM registration needs. */
export async function loadAccount(name: Exclude<Name, "operator">) {
  const mnemonic = readMnemonics()[name];
  const native = await deriveNativeAccount(mnemonic);
  const evm = await deriveEvmAccount(mnemonic);
  const pqc = derivePqcCanonical(native.address, mnemonic);
  return { name, mnemonic, native, evm, pqc };
}

/**
 * The log operator also sends EVM transactions, so its qor1 and 0x addresses
 * must be the same 20 bytes: a unified (eth-path) account, not a native one.
 */
export async function loadOperator() {
  return deriveUnifiedAccount(readMnemonics().operator, 0);
}
