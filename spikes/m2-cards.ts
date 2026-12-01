/** Sign each honest persona's recipient card and submit it to the log. */
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { deriveSealKeys, signRecipientCard } from "@qorechain/qoreseal";
import { loadAccount, type Name } from "./lib/accounts.js";
import { CHAIN_ID } from "./lib/chain.js";

export const LOG = process.env.LOG_URL ?? "http://127.0.0.1:8787";

export async function submitCard(name: Exclude<Name, "operator">, index = 0) {
  const a = await loadAccount(name);
  const privateKey = typeof a.native.privateKey === "string" ? Buffer.from(String(a.native.privateKey).replace(/^0x/, ""), "hex") : a.native.privateKey;
  const card = signRecipientCard({
    chainId: CHAIN_ID,
    address: a.native.address,
    keys: deriveSealKeys({ mnemonic: a.mnemonic, index }),
    classicalKey: classicalKeyFromPrivate(new Uint8Array(privateKey), "secp256k1"),
    pqKey: { secretKey: a.pqc.secretKey },
  });
  const res = await fetch(`${LOG}/v1/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(card) });
  return { name, status: res.status, ...((await res.json()) as object) };
}

// By file name, so that the check stays false when this is bundled into another script.
if (process.argv[1]?.endsWith("m2-cards.ts")) {
  for (const name of ["dana", "bea", "cole"] as const) console.log(await submitCard(name));
}
