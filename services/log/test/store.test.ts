import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mldsa87 } from "@qorechain/pqc";
import { qorechainTypes, REGISTER_KEM_KEY_TYPE_URL } from "@qorechain/sdk";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { entryLeafHash, rootHash, verifyInclusion, verifyTreeHead, type KemEntry } from "kagami-pq";
import { describe, expect, it } from "vitest";
import { entriesFromTx, sha3Hex } from "../src/events.js";
import { LogStore } from "../src/store.js";

const key = mldsa87.keygen(new Uint8Array(32).fill(3));
const dir = () => mkdtempSync(join(tmpdir(), "kagami-"));
const entry = (i: number): KemEntry => ({
  v: 1, kind: "kem-register", address: `qor1synthetic${i}`, height: i, txIndex: 0, eventIndex: 0,
  txHash: i.toString(16).padStart(64, "0"), kemKeySha3: "a".repeat(64),
});

describe("LogStore", () => {
  it("appends once, signs heads and serves verifiable proofs", () => {
    const store = new LogStore(dir(), key);
    expect(store.append([entry(1), entry(2), entry(3)], 3)).toHaveLength(3);
    expect(store.append([entry(2)], 4)).toHaveLength(0);
    const sth = store.head(4);
    expect(verifyTreeHead(sth, key.publicKey)).toBe(true);
    expect(verifyInclusion({ leaf: entryLeafHash(store.entries[1]!), index: 1, size: 3, proof: store.inclusion(1, 3), root: sth.rootHash })).toBe(true);
  });

  it("rebuilds the same root after a restart, even with a half-written line", () => {
    const d = dir();
    const first = new LogStore(d, key);
    first.append([entry(1), entry(2)], 2);
    const root = first.head(2).rootHash;
    appendFileSync(join(d, "entries.jsonl"), '{"v":1,"kind":"kem-re');
    const again = new LogStore(d, key);
    expect(again.size).toBe(2);
    expect(again.head(2).rootHash).toBe(root);
    again.append([entry(3)], 3);
    expect(new LogStore(d, key).size).toBe(3);
  });

  it("counts key registrations and the addresses behind them, across restarts", () => {
    const d = dir();
    const store = new LogStore(d, key);
    store.append([entry(1), entry(2), entry(2), { ...entry(3), address: entry(1).address }], 3);
    const again = new LogStore(d, key);
    expect([again.keyRegistrations, again.keyAddresses.size]).toEqual([3, new Set([entry(1).address, entry(2).address]).size]);
  });

  it("lists the newest registration of each address, newest first", () => {
    const store = new LogStore(dir(), key);
    store.append([entry(1), entry(2), { ...entry(3), address: entry(2).address }], 3);
    expect(store.recentRegistrations(5).map((r) => [r.index, r.address])).toEqual([[2, entry(2).address], [0, entry(1).address]]);
  });

  it("keeps the head it first stored for each size, across restarts and re-signing", () => {
    const d = dir();
    const store = new LogStore(d, key);
    store.append([entry(1), entry(2)], 2);
    const two = store.storedHead(2)!;
    store.head(50); // re-signed for freshness: the stored one must not move
    store.append([entry(3)], 51);
    const again = new LogStore(d, key);
    expect(again.storedHead(2)).toEqual(two);
    expect(again.storedHead(3)?.treeSize).toBe(3);
    expect(again.storedHead(1)).toBeUndefined();
  });

  it("refuses to start when a stored entry was edited or removed", () => {
    const d = dir();
    new LogStore(d, key).append([entry(1), entry(2)], 2);
    const path = join(d, "entries.jsonl");
    const original = readFileSync(path, "utf8");
    writeFileSync(path, original.replace("qor1synthetic1", "qor1attacker00"));
    expect(() => new LogStore(d, key)).toThrow(/do not match the signed tree head/);
    writeFileSync(path, original.split("\n")[0] + "\n");
    expect(() => new LogStore(d, key)).toThrow(/do not match the signed tree head/);
  });
});

describe("entriesFromTx", () => {
  const publicKey = new Uint8Array(1568).fill(9);
  const register = { typeUrl: REGISTER_KEM_KEY_TYPE_URL, value: qorechainTypes.pqc.MsgRegisterKEMKey.encode({ sender: "qor1a", algorithmId: 2, publicKey }).finish() };
  const tx = (typeUrl: string, value: Uint8Array) =>
    Buffer.from(TxRaw.encode(TxRaw.fromPartial({ bodyBytes: TxBody.encode(TxBody.fromPartial({ messages: [{ typeUrl, value }] })).finish() })).finish()).toString("base64");
  const events = [{ type: "pqc_kem_key_registered", attributes: [{ key: "address", value: "qor1a" }, { key: "msg_index", value: "0" }] }];
  const record = { height: 5, txIndex: 1, hash: "ab", code: 0, events };

  it("hashes the key from the message", async () => {
    const [e] = await entriesFromTx({ ...record, tx: tx(register.typeUrl, register.value) }, async () => null);
    expect(e).toMatchObject({ kind: "kem-register", address: "qor1a", height: 5, kemKeySha3: sha3Hex(publicKey) });
  });
  it("asks the registry when the message is wrapped, and ignores failed txs", async () => {
    const wrapped = tx("/cosmos.group.v1.MsgExec", new Uint8Array());
    const [e] = await entriesFromTx({ ...record, tx: wrapped }, async () => "c".repeat(64));
    expect(e?.kemKeySha3).toBe("c".repeat(64));
    expect(await entriesFromTx({ ...record, code: 5, tx: wrapped }, async () => null)).toEqual([]);
  });
});
