/** Accept a recipient card only after checking it against the account's keys on chain. */
import { verifyRecipientCard, type RecipientCard } from "@qorechain/qoreseal";
import type { CardEntry } from "kagami-pq";
import { getJson, REST } from "./chain.js";
import { sha3Hex } from "./events.js";

export const CHAIN_ID = "qorechain-diana";

export async function verifyCard(card: RecipientCard, receivedHeight: number): Promise<CardEntry> {
  const address = card?.address;
  if (typeof address !== "string" || !/^qor1[0-9a-z]{38,90}$/.test(address)) throw new RangeError("card has no valid address");
  const kem = await getJson(`${REST}/qorechain/pqc/v1/kem/${address}`, {}, 3);
  if (!kem.found) throw new RangeError("this address has no KEM key registered on chain");
  const pqc = await getJson(`${REST}/qorechain/pqc/v1/account/${address}`, {}, 3);
  if (!pqc.found) throw new RangeError("this address has no ML-DSA key registered on chain");
  const mlkemPublicKey = new Uint8Array(Buffer.from(kem.key.public_key, "base64"));
  try {
    verifyRecipientCard({ card, chainId: CHAIN_ID, address, mlkemPublicKey, pqPublicKey: new Uint8Array(Buffer.from(pqc.account.public_key, "base64")) });
  } catch (err) {
    throw new RangeError(`card rejected: ${(err as Error).message}`);
  }
  // Keep only the signed fields: nothing unsigned gets into the log.
  const { version, chainId, mlkemKeySha3, x25519PublicKey, issuedAt, signature } = card;
  return {
    v: 1, kind: "card", address, kemKeySha3: sha3Hex(mlkemPublicKey), receivedHeight,
    card: { version, chainId, address, mlkemKeySha3, x25519PublicKey, issuedAt, signature },
  };
}
