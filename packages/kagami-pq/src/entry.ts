/** What the log records, and the exact bytes that are hashed into the tree. */
import type { RecipientCard } from "@qorechain/qoreseal";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { leafHash } from "./merkle.js";

export interface KemEntry {
  v: 1;
  kind: "kem-register" | "kem-remove";
  address: string;
  height: number;
  /** Position of the tx in its block, and of the event in the tx: chain order within a height. */
  txIndex: number;
  eventIndex: number;
  txHash: string;
  /** Hex SHA3-256 of the ML-KEM public key; null for a removal, or when it could not be recovered. */
  kemKeySha3: string | null;
}

/** A recipient card the log accepted after verifying it against the account's keys on chain. */
export interface CardEntry {
  v: 1;
  kind: "card";
  address: string;
  /** The registered key the card names. */
  kemKeySha3: string;
  /** Chain head when the log accepted it. */
  receivedHeight: number;
  card: RecipientCard;
}

export type LogEntry = KemEntry | CardEntry;

export const isKemEntry = (e: LogEntry): e is KemEntry => e.kind !== "card";

/** JSON with object keys sorted, so every implementation hashes the same bytes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const entryLeafHash = (entry: LogEntry): Uint8Array => leafHash(utf8ToBytes(canonicalJson(entry)));

export const chainOrder = (a: KemEntry, b: KemEntry): number =>
  a.height - b.height || a.txIndex - b.txIndex || a.eventIndex - b.eventIndex;
