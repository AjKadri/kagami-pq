/** Merkle tree hashing and proofs as in RFC 6962 / RFC 9162 section 2.1 (SHA-256). */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

export type Hex = string;

export const leafHash = (data: Uint8Array): Uint8Array => sha256(concatBytes(Uint8Array.of(0), data));
const nodeHash = (l: Uint8Array, r: Uint8Array) => sha256(concatBytes(Uint8Array.of(1), l, r));

/** Largest power of two strictly below n (n >= 2). */
function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

function subtreeRoot(leaves: Uint8Array[], from: number, to: number): Uint8Array {
  if (to - from === 1) return leaves[from]!;
  const mid = from + split(to - from);
  return nodeHash(subtreeRoot(leaves, from, mid), subtreeRoot(leaves, mid, to));
}

export function rootHash(leaves: Uint8Array[], size = leaves.length): Hex {
  if (!Number.isInteger(size) || size < 0 || size > leaves.length) throw new RangeError(`bad tree size ${size}`);
  return bytesToHex(size === 0 ? sha256(new Uint8Array()) : subtreeRoot(leaves, 0, size));
}

export function inclusionProof(leaves: Uint8Array[], index: number, size = leaves.length): Hex[] {
  if (!Number.isInteger(index) || !Number.isInteger(size) || index < 0 || index >= size || size > leaves.length) {
    throw new RangeError(`bad inclusion request: index ${index}, size ${size}`);
  }
  const path = (m: number, from: number, to: number): Uint8Array[] => {
    if (to - from === 1) return [];
    const mid = from + split(to - from);
    return m < mid
      ? [...path(m, from, mid), subtreeRoot(leaves, mid, to)]
      : [...path(m, mid, to), subtreeRoot(leaves, from, mid)];
  };
  return path(index, 0, size).map((h) => bytesToHex(h));
}

export function consistencyProof(leaves: Uint8Array[], first: number, second = leaves.length): Hex[] {
  if (!Number.isInteger(first) || !Number.isInteger(second) || first < 1 || first > second || second > leaves.length) {
    throw new RangeError(`bad consistency request: ${first} to ${second}`);
  }
  const sub = (m: number, from: number, to: number, complete: boolean): Uint8Array[] => {
    if (m === to - from) return complete ? [] : [subtreeRoot(leaves, from, to)];
    const k = split(to - from);
    return m <= k
      ? [...sub(m, from, from + k, complete), subtreeRoot(leaves, from + k, to)]
      : [...sub(m - k, from + k, to, false), subtreeRoot(leaves, from, from + k)];
  };
  return sub(first, 0, second, true).map((h) => bytesToHex(h));
}

const isHash = (s: unknown): s is Hex => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
// Plain arithmetic, not bit operators, so sizes past 2^31 stay correct.
const odd = (n: number) => n % 2 === 1;
const half = (n: number) => Math.floor(n / 2);

/** RFC 9162 section 2.1.3.2. Returns false, never throws, on malformed input. */
export function verifyInclusion(args: { leaf: Uint8Array; index: number; size: number; proof: Hex[]; root: Hex }): boolean {
  const { leaf, index, size, proof, root } = args;
  if (!isCount(index) || !isCount(size) || index >= size || !isHash(root) || !Array.isArray(proof) || !proof.every(isHash)) return false;
  let fn = index;
  let sn = size - 1;
  let r = leaf;
  for (const p of proof.map((h) => hexToBytes(h))) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      r = nodeHash(p, r);
      while (!odd(fn) && fn !== 0) {
        fn = half(fn);
        sn = half(sn);
      }
    } else {
      r = nodeHash(r, p);
    }
    fn = half(fn);
    sn = half(sn);
  }
  return sn === 0 && bytesToHex(r) === root;
}

/** RFC 9162 section 2.1.4.2: is the tree with `secondRoot` an append-only extension of `firstRoot`? */
export function verifyConsistency(args: { first: number; second: number; firstRoot: Hex; secondRoot: Hex; proof: Hex[] }): boolean {
  const { first, second, firstRoot, secondRoot, proof } = args;
  if (!isCount(first) || !isCount(second) || first < 1 || first > second) return false;
  if (!isHash(firstRoot) || !isHash(secondRoot) || !Array.isArray(proof) || !proof.every(isHash)) return false;
  if (first === second) return proof.length === 0 && firstRoot === secondRoot;
  if (proof.length === 0) return false;
  let power = 1;
  while (power < first) power *= 2;
  const path = (power === first ? [firstRoot, ...proof] : [...proof]).map((h) => hexToBytes(h));
  let fn = first - 1;
  let sn = second - 1;
  while (odd(fn)) {
    fn = half(fn);
    sn = half(sn);
  }
  let fr = path[0]!;
  let sr = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      fr = nodeHash(c, fr);
      sr = nodeHash(c, sr);
      while (!odd(fn) && fn !== 0) {
        fn = half(fn);
        sn = half(sn);
      }
    } else {
      sr = nodeHash(sr, c);
    }
    fn = half(fn);
    sn = half(sn);
  }
  return sn === 0 && bytesToHex(fr) === firstRoot && bytesToHex(sr) === secondRoot;
}
