import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { mldsa87 } from "@qorechain/pqc";
import { describe, expect, it } from "vitest";
import {
  consistencyProof, entryLeafHash, inclusionProof, leafHash, logIdOf, rootHash, signTreeHead,
  verifyConsistency, verifyInclusion, verifyTreeHead, type KemEntry,
} from "../src/index.js";

const entry = (i: number): KemEntry => ({
  v: 1, kind: "kem-register", address: `qor1synthetic${i}`, height: 100 + i, txIndex: 0, eventIndex: 0,
  txHash: i.toString(16).padStart(64, "0"), kemKeySha3: (i + 1).toString(16).padStart(64, "0"),
});
const entries = (n: number) => Array.from({ length: n }, (_, i) => entry(i));
const flip = (hex: string) => (hex[0] === "0" ? "1" : "0") + hex.slice(1);

describe("RFC 6962 reference vectors", () => {
  // Leaves and roots from the certificate-transparency reference test suite.
  const data = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"];
  const leaves = data.map((d) => leafHash(hexToBytes(d)));
  const roots = [
    "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d",
    "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
    "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77",
    "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
    "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4",
    "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
    "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c",
    "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328",
  ];
  it("computes every root", () => roots.forEach((r, i) => expect(rootHash(leaves, i + 1)).toBe(r)));
});

describe("proofs for every tree size up to 40", () => {
  const leaves = entries(40).map(entryLeafHash);
  it("accepts every inclusion proof and rejects the wrong index", () => {
    for (let size = 1; size <= 40; size++) {
      const root = rootHash(leaves, size);
      for (let index = 0; index < size; index++) {
        const proof = inclusionProof(leaves, index, size);
        expect(verifyInclusion({ leaf: leaves[index]!, index, size, proof, root })).toBe(true);
        if (size > 1) expect(verifyInclusion({ leaf: leaves[index]!, index: (index + 1) % size, size, proof, root })).toBe(false);
      }
    }
  });
  it("accepts every consistency proof", () => {
    for (let second = 1; second <= 40; second++) {
      for (let first = 1; first <= second; first++) {
        const proof = consistencyProof(leaves, first, second);
        expect(verifyConsistency({ first, second, firstRoot: rootHash(leaves, first), secondRoot: rootHash(leaves, second), proof })).toBe(true);
      }
    }
  });
});

describe("M1: a tampered entry fails inclusion", () => {
  const list = entries(13);
  const leaves = list.map(entryLeafHash);
  const root = rootHash(leaves);
  const index = 5;
  const proof = inclusionProof(leaves, index);
  const check = (e: KemEntry) => verifyInclusion({ leaf: entryLeafHash(e), index, size: 13, proof, root });

  it("accepts the untouched entry", () => expect(check(list[index]!)).toBe(true));
  it.each([
    ["kemKeySha3", { kemKeySha3: "f".repeat(64) }],
    ["address", { address: "qor1attacker" }],
    ["height", { height: 999 }],
    ["txHash", { txHash: "a".repeat(64) }],
    ["kind", { kind: "kem-remove" as const }],
  ])("rejects a changed %s", (_name, change) => expect(check({ ...list[index]!, ...change })).toBe(false));
  it("rejects a damaged proof, a short proof and a wrong root", () => {
    const leaf = leaves[index]!;
    expect(verifyInclusion({ leaf, index, size: 13, proof: [flip(proof[0]!), ...proof.slice(1)], root })).toBe(false);
    expect(verifyInclusion({ leaf, index, size: 13, proof: proof.slice(1), root })).toBe(false);
    expect(verifyInclusion({ leaf, index, size: 13, proof, root: flip(root) })).toBe(false);
  });
});

describe("M1: a rewritten history fails consistency", () => {
  const honest = entries(20).map(entryLeafHash);
  const first = 11;
  const firstRoot = rootHash(honest, first); // what a monitor saved earlier

  const check = (later: Uint8Array[]) =>
    verifyConsistency({ first, second: later.length, firstRoot, secondRoot: rootHash(later), proof: consistencyProof(later, first) });

  it("accepts honest appends", () => expect(check(honest)).toBe(true));
  it("rejects an edited old entry", () => {
    for (let i = 0; i < first; i++) {
      const later = [...honest];
      later[i] = entryLeafHash({ ...entry(i), kemKeySha3: "f".repeat(64) });
      expect(check(later), `rewrite at ${i}`).toBe(false);
    }
  });
  it("rejects a deleted, inserted or reordered entry", () => {
    expect(check(honest.filter((_, i) => i !== 3))).toBe(false);
    expect(check([...honest.slice(0, 3), entryLeafHash(entry(99)), ...honest.slice(3)])).toBe(false);
    expect(check([honest[1]!, honest[0]!, ...honest.slice(2)])).toBe(false);
  });
  it("rejects a tree that shrank", () => {
    expect(verifyConsistency({ first: 20, second: 11, firstRoot: rootHash(honest), secondRoot: firstRoot, proof: [] })).toBe(false);
  });
});

describe("signed tree heads", () => {
  const key = mldsa87.keygen(new Uint8Array(32).fill(7));
  const other = mldsa87.keygen(new Uint8Array(32).fill(8));
  const sth = signTreeHead({ v: 1, logId: logIdOf(key.publicKey), treeSize: 3, rootHash: rootHash(entries(3).map(entryLeafHash)), timestamp: 1, indexedHeight: 2 }, key.secretKey);
  it("verifies with the pinned key", () => expect(verifyTreeHead(sth, key.publicKey)).toBe(true));
  it("rejects another key and any changed field", () => {
    expect(verifyTreeHead(sth, other.publicKey)).toBe(false);
    expect(verifyTreeHead({ ...sth, treeSize: 4 }, key.publicKey)).toBe(false);
    expect(verifyTreeHead({ ...sth, rootHash: flip(sth.rootHash) }, key.publicKey)).toBe(false);
    expect(verifyTreeHead({ ...sth, indexedHeight: 3 }, key.publicKey)).toBe(false);
    expect(verifyTreeHead({ ...sth, signature: "zz" }, key.publicKey)).toBe(false);
    expect(bytesToHex(key.publicKey).length).toBe(2592 * 2);
  });
});
