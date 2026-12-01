/**
 * Turn a transaction into log entries. We follow the chain's events, not the
 * message type, because a registration can be executed from inside another
 * message (authz, x/group, abstract accounts).
 */
import { createHash } from "node:crypto";
import { qorechainTypes, REGISTER_KEM_KEY_TYPE_URL } from "@qorechain/sdk";
import { MsgExec } from "cosmjs-types/cosmos/authz/v1beta1/tx";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import type { KemEntry } from "kagami-pq";
import { getJson, REST, type TxRecord } from "./chain.js";

export const sha3Hex = (b: Uint8Array) => createHash("sha3-256").update(b).digest("hex");

interface AnyMsg { typeUrl: string; value: Uint8Array }

/** Registrations visible in a message, looking inside authz MsgExec. */
function registrations(msg: AnyMsg, depth = 0): { sender: string; keySha3: string }[] {
  if (msg.typeUrl === REGISTER_KEM_KEY_TYPE_URL) {
    const m = qorechainTypes.pqc.MsgRegisterKEMKey.decode(msg.value);
    return [{ sender: m.sender, keySha3: sha3Hex(m.publicKey) }];
  }
  if (msg.typeUrl === "/cosmos.authz.v1beta1.MsgExec" && depth < 3) {
    return MsgExec.decode(msg.value).msgs.flatMap((inner) => registrations(inner, depth + 1));
  }
  return [];
}

export type KeyLookup = (address: string, height: number) => Promise<string | null>;

/**
 * Fallback when the key is not in the tx itself: the registry as it stood at
 * that height. Returns null rather than a key from any other registration.
 */
export const keyFromRegistry: KeyLookup = async (address, height) => {
  for (const headers of [{}, { "x-cosmos-block-height": String(height) }]) {
    try {
      const body = await getJson(`${REST}/qorechain/pqc/v1/kem/${address}`, headers as Record<string, string>, 3);
      if (body.found && Number(body.key.registered_height) === height) return sha3Hex(Buffer.from(body.key.public_key, "base64"));
    } catch {
      // A pruned node cannot answer for an old height; try nothing further for it.
    }
  }
  return null;
};

export async function entriesFromTx(t: TxRecord, lookup: KeyLookup = keyFromRegistry): Promise<KemEntry[]> {
  if (t.code !== 0) return [];
  const relevant = t.events
    .map((event, eventIndex) => ({ event, eventIndex }))
    .filter(({ event }) => event.type === "pqc_kem_key_registered" || event.type === "pqc_kem_key_removed");
  if (relevant.length === 0) return [];
  const body = TxBody.decode(TxRaw.decode(Buffer.from(t.tx, "base64")).bodyBytes);
  // Several registrations by one account in one message are matched in order.
  const used = new Map<string, number>();

  const out: KemEntry[] = [];
  for (const { event, eventIndex } of relevant) {
    const attr = Object.fromEntries(event.attributes.map((a) => [a.key, a.value]));
    const address = attr.address;
    if (!address) continue;
    const kind = event.type === "pqc_kem_key_registered" ? "kem-register" : "kem-remove";
    let kemKeySha3: string | null = null;
    if (kind === "kem-register") {
      const msgIndex = Number(attr.msg_index ?? 0);
      const msg = body.messages[msgIndex];
      const mine = msg ? registrations(msg).filter((r) => r.sender === address) : [];
      const n = used.get(`${msgIndex}:${address}`) ?? 0;
      used.set(`${msgIndex}:${address}`, n + 1);
      kemKeySha3 = mine[n]?.keySha3 ?? (await lookup(address, t.height));
    }
    out.push({ v: 1, kind, address, height: t.height, txIndex: t.txIndex, eventIndex, txHash: t.hash.toUpperCase(), kemKeySha3 });
  }
  return out;
}
