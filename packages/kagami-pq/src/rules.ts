/**
 * The monitor rules, computed from log entries alone so that anyone holding the
 * log (the monitor, safeSeal, an auditor) reaches the same answer.
 */
import { chainOrder, type KemEntry, type LogEntry } from "./entry.js";

export type Rule = "R1" | "R2" | "R3";

export interface Finding {
  /** R1 key changed, R2 key copied, R3 key not bound by a card. */
  rule: Rule;
  address: string;
  entryIndex: number;
  height: number;
  txHash: string;
  kemKeySha3: string | null;
  /** R1: the key that was replaced. */
  previousKeySha3?: string | null;
  /** R2: the first address that registered this key. */
  firstHolder?: string;
}

export interface AddressState {
  address: string;
  /** Null when the key was removed. */
  registered: { kemKeySha3: string | null; entry: KemEntry; entryIndex: number } | null;
  /** The last time this address replaced a key with a different one. */
  changed: Finding | null;
  /** Set when the current key was first registered by another address. */
  copiedFrom: string | null;
  /** The log holds a verified card for the current key. */
  bound: boolean;
}

interface Account {
  last: KemEntry;
  lastIndex: number;
  /** Most recent key ever registered, kept across removals. */
  lastKey: string | null | undefined;
  changed: Finding | null;
}

export class RuleState {
  private accounts = new Map<string, Account>();
  private firstHolder = new Map<string, { address: string; entry: KemEntry }>();
  private cards = new Set<string>();

  /** Feed entries in log order. Returns what this entry newly triggers. */
  apply(entryIndex: number, entry: LogEntry): Finding[] {
    if (entry.kind === "card") {
      this.cards.add(`${entry.address}:${entry.kemKeySha3}`);
      return [];
    }
    const { address, kemKeySha3, height, txHash } = entry;
    const account = this.accounts.get(address);
    // An older event discovered late is history: it must not replace newer state.
    if (account && chainOrder(entry, account.last) < 0) return [];
    const base = { address, entryIndex, height, txHash, kemKeySha3 };
    const next: Account = {
      last: entry, lastIndex: entryIndex, changed: account?.changed ?? null,
      lastKey: entry.kind === "kem-register" ? kemKeySha3 : account?.lastKey,
    };
    this.accounts.set(address, next);
    if (entry.kind === "kem-remove") return [];

    const findings: Finding[] = [];
    const previous = account?.lastKey;
    // An unrecoverable key (null) counts as a change: fail closed.
    if (previous !== undefined && (previous !== kemKeySha3 || kemKeySha3 === null)) {
      next.changed = { rule: "R1", ...base, previousKeySha3: previous };
      findings.push(next.changed);
    }
    if (kemKeySha3 !== null) {
      const first = this.firstHolder.get(kemKeySha3);
      if (!first || chainOrder(entry, first.entry) < 0) this.firstHolder.set(kemKeySha3, { address, entry });
      else if (first.address !== address) findings.push({ rule: "R2", ...base, firstHolder: first.address });
    }
    if (!this.cards.has(`${address}:${kemKeySha3}`)) findings.push({ rule: "R3", ...base });
    return findings;
  }

  status(address: string): AddressState {
    const a = this.accounts.get(address);
    if (!a) return { address, registered: null, changed: null, copiedFrom: null, bound: false };
    const registered = a.last.kind === "kem-register" ? { kemKeySha3: a.last.kemKeySha3, entry: a.last, entryIndex: a.lastIndex } : null;
    const key = registered?.kemKeySha3 ?? null;
    const first = key === null ? undefined : this.firstHolder.get(key);
    return {
      address,
      registered,
      changed: a.changed,
      copiedFrom: first && first.address !== address ? first.address : null,
      bound: key !== null && this.cards.has(`${address}:${key}`),
    };
  }
}
