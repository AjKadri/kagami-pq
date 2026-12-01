import { createHash } from "node:crypto";
import { createClient, directSignerFromPrivateKey, ensurePqcRegistered, fetchKemKey, msg } from "@qorechain/sdk";
import { loadAccount, type Name } from "./accounts.js";
import { balanceUqor, confirmTx, REST } from "./chain.js";

export const sha3 = (b: Uint8Array) => createHash("sha3-256").update(b).digest("hex");

/** A hybrid-signing client for a persona, with its ML-DSA-87 key registered once. */
export async function persona(name: Exclude<Name, "operator">) {
  const a = await loadAccount(name);
  const balance = await balanceUqor(a.native.address);
  if (balance === 0n) throw new Error(`${name} ${a.native.address} has no funds yet`);
  const client = createClient({ network: "testnet" });
  const signer = await directSignerFromPrivateKey(a.native.privateKey, "qor");
  const tx = await client.connectTx(signer, { pqcKeypair: a.pqc });
  const pqc = await ensurePqcRegistered(tx, { pqcKeypair: a.pqc, rest: REST });
  console.log(`${name} ${a.native.address} balance ${balance} uqor; PQC key:`, JSON.stringify(pqc, (_, v) => (typeof v === "bigint" ? String(v) : v)).slice(0, 300));
  return { ...a, tx };
}

export async function registerKem(p: Awaited<ReturnType<typeof persona>>, publicKey: Uint8Array) {
  const res = await p.tx.signAndBroadcast([msg.pqc.registerKemKey({ sender: p.native.address, publicKey })], "auto");
  const onChain = await confirmTx(res.transactionHash);
  return { hash: res.transactionHash, ...onChain };
}

export async function registeredKeySha3(address: string): Promise<string | undefined> {
  const { found, key } = await fetchKemKey({ rest: REST, address });
  return found && key ? sha3(key.publicKey) : undefined;
}
