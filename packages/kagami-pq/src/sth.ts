/** Signed tree heads: ML-DSA-87 over a domain-separated canonical encoding. */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { mldsa87 } from "@qorechain/pqc";
import { canonicalJson } from "./entry.js";

export interface TreeHead {
  v: 1;
  /** Hex SHA-256 of the log's public key. */
  logId: string;
  treeSize: number;
  rootHash: string;
  /** Unix milliseconds. */
  timestamp: number;
  /** Chain height the log has indexed through. */
  indexedHeight: number;
}

export interface SignedTreeHead extends TreeHead {
  /** Hex ML-DSA-87 signature. */
  signature: string;
}

export const logIdOf = (publicKey: Uint8Array): string => bytesToHex(sha256(publicKey));

export const treeHeadSignBytes = ({ v, logId, treeSize, rootHash, timestamp, indexedHeight }: TreeHead): Uint8Array =>
  utf8ToBytes(`kagami-pq/sth/v1\n${canonicalJson({ v, logId, treeSize, rootHash, timestamp, indexedHeight })}`);

export function signTreeHead(head: TreeHead, secretKey: Uint8Array): SignedTreeHead {
  return { ...head, signature: bytesToHex(mldsa87.sign(secretKey, treeHeadSignBytes(head))) };
}

/** True only when signed by the key you pinned. Never throws. */
export function verifyTreeHead(sth: SignedTreeHead, publicKey: Uint8Array): boolean {
  try {
    return sth.v === 1 && sth.logId === logIdOf(publicKey) && mldsa87.verify(publicKey, treeHeadSignBytes(sth), hexToBytes(sth.signature));
  } catch {
    return false;
  }
}
