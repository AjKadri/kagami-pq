/** S3 follow-up (offline): who can read what is sealed to a copied key? */
import { deriveSealKeys, open, seal } from "@qorechain/qoreseal";
import { loadAccount } from "./lib/accounts.js";

const bea = deriveSealKeys({ mnemonic: (await loadAccount("bea")).mnemonic });
const mallory = deriveSealKeys({ mnemonic: (await loadAccount("mallory")).mnemonic });
// What a sender resolves for Mallory's address: Bea's ML-KEM key (registered) and, in hybrid mode, Mallory's X25519 key (from Mallory's card).
const recipient = { mlkemPublicKey: bea.mlkemPublicKey, x25519PublicKey: mallory.x25519PublicKey };
const base = { chainId: "qorechain-diana", purpose: "kagami-vault" };
for (const mode of ["hybrid", "mlkem"] as const) {
  const envelope = seal({ ...base, mode, recipients: [recipient], plaintext: new TextEncoder().encode("synthetic") });
  for (const [name, keys] of [["bea", bea], ["mallory", mallory]] as const) {
    let result: string;
    try { open({ ...base, envelope, keys }); result = "CAN READ"; }
    catch (e) { result = `cannot read (${(e as { code: string }).code})`; }
    console.log(`${mode.padEnd(6)} ${name.padEnd(7)} ${result}`);
  }
}
