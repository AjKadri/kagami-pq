/** S2: can we fetch every past KEM key registration/removal with CometBFT tx_search? */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fetchKemKey, qorechainTypes, REGISTER_KEM_KEY_TYPE_URL } from "@qorechain/sdk";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { getJson, REST, RPC } from "./lib/chain.js";

interface Tx { hash: string; height: string; index: number; tx: string; tx_result: { code: number; events: { type: string; attributes: { key: string; value: string }[] }[] } }

async function search(query: string): Promise<Tx[]> {
  const all: Tx[] = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ query: `"${query}"`, per_page: "100", page: String(page), order_by: '"asc"' });
    const { result } = await getJson(`${RPC}/tx_search?${params}`);
    all.push(...result.txs);
    if (all.length >= Number(result.total_count) || result.txs.length === 0) return all;
  }
}

const byAction = await search(`message.action='${REGISTER_KEM_KEY_TYPE_URL}'`);
const byEvent = await search("pqc_kem_key_registered.address EXISTS");
const removed = await search("pqc_kem_key_removed.address EXISTS");
const status = await getJson(`${RPC}/status`);

const actionHashes = new Set(byAction.map((t) => t.hash));
const outsideAction = byEvent.filter((t) => !actionHashes.has(t.hash));

interface Entry { op: "register" | "remove"; address: string; height: number; index: number; msgIndex: number; hash: string; keySha3?: string }
const entries: Entry[] = [];
let wrapped = 0;
for (const t of [...byEvent, ...removed.filter((r) => !byEvent.some((e) => e.hash === r.hash))]) {
  if (t.tx_result.code !== 0) continue;
  const body = TxBody.decode(TxRaw.decode(Buffer.from(t.tx, "base64")).bodyBytes);
  for (const ev of t.tx_result.events) {
    if (ev.type !== "pqc_kem_key_registered" && ev.type !== "pqc_kem_key_removed") continue;
    const attr = Object.fromEntries(ev.attributes.map((a) => [a.key, a.value]));
    const msgIndex = Number(attr.msg_index ?? 0);
    const op = ev.type === "pqc_kem_key_registered" ? "register" : "remove";
    let keySha3: string | undefined;
    if (op === "register") {
      const any = body.messages[msgIndex];
      if (any?.typeUrl === REGISTER_KEM_KEY_TYPE_URL) {
        const m = qorechainTypes.pqc.MsgRegisterKEMKey.decode(any.value);
        keySha3 = createHash("sha3-256").update(m.publicKey).digest("hex");
      } else wrapped++;
    }
    entries.push({ op, address: attr.address!, height: Number(t.height), index: t.index, msgIndex, hash: t.hash, keySha3 });
  }
}
entries.sort((a, b) => a.height - b.height || a.index - b.index || a.msgIndex - b.msgIndex);

// Replay the history and compare the result with the live REST registry.
const current = new Map<string, string | undefined>();
for (const e of entries) e.op === "register" ? current.set(e.address, e.keySha3) : current.delete(e.address);
const sample = [...current.keys()].filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 20)) === 0).slice(0, 20);
let matched = 0;
for (const address of sample) {
  const { found, key } = await fetchKemKey({ rest: REST, address });
  if (found && key && createHash("sha3-256").update(key.publicKey).digest("hex") === current.get(address)) matched++;
  else console.log("mismatch", address);
}

const holders = new Map<string, Set<string>>();
for (const e of entries) if (e.keySha3) (holders.get(e.keySha3) ?? holders.set(e.keySha3, new Set()).get(e.keySha3)!).add(e.address);
const shared = [...holders].filter(([, s]) => s.size > 1);

console.log({
  nodeEarliestHeight: status.result.sync_info.earliest_block_height,
  nodeLatestHeight: status.result.sync_info.latest_block_height,
  txsByMessageAction: byAction.length,
  txsByEvent: byEvent.length,
  txsOnlyFoundByEvent: outsideAction.length,
  removalTxs: removed.length,
  successfulEntries: entries.length,
  wrappedRegistrationsWithoutDecodedKey: wrapped,
  addressesWithKeyNow: current.size,
  restSampleMatched: `${matched}/${sample.length}`,
  keysHeldByMoreThanOneAddress: shared.length,
  first: entries[0] && `${entries[0].height} ${entries[0].hash}`,
  last: entries.at(-1) && `${entries.at(-1)!.height} ${entries.at(-1)!.hash}`,
});
for (const [sha, set] of shared.slice(0, 5)) {
  console.log("shared key", sha, "addresses:", set.size);
  for (const e of entries.filter((e) => e.keySha3 === sha).slice(0, 6)) console.log("   ", e.height, e.address, e.hash);
}
writeFileSync(new URL("../.secrets/s2-history.json", import.meta.url), JSON.stringify(entries));
