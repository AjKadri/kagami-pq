/**
 * safeSeal: QoreSeal's seal-to-addresses, with the checks the log makes
 * possible. All of it runs where the plaintext is (the browser), and trusts
 * neither the monitor nor the log server: the log is verified against its
 * signed root, the keys are read from the chain, and the card is verified here.
 *
 * It never fails open: a recipient that cannot be checked is refused.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { seal, verifyRecipientCard, type RecipientCard, type SealRecipient } from "@qorechain/qoreseal";
import type { CardEntry, LogEntry } from "./entry.js";
import { Follower, httpSource, type LogSource } from "./follower.js";
import { TESTNET_LOG_ID } from "./pinned.js";
import { RuleState } from "./rules.js";

export const DEFAULT_HOLD_MS = 5 * 60_000;
const MAX_LAG_BLOCKS = 10;
const MAX_HEAD_AGE_MS = 5 * 60_000;

export type RefusalCode =
  | "log-unverified" | "log-stale" | "no-key" | "not-in-log" | "unbound"
  | "copied-key" | "key-not-approved" | "hold" | "chain-unavailable";

/** Only a judgement about the key can be overridden, never a failure to verify. */
export const OVERRIDABLE: readonly RefusalCode[] = ["copied-key", "key-not-approved", "hold"];

export interface Refusal {
  address: string;
  code: RefusalCode;
  reason: string;
  /** Fingerprint of the key currently on chain, when it could be read. */
  keySha3?: string;
  changedAt?: { height: number; txHash: string };
  firstHolder?: string;
  holdUntil?: number;
}

export interface Override {
  address: string;
  code: RefusalCode;
  /** Why a person decided to go ahead; kept with the result. */
  reason: string;
}

export interface Policy {
  /** How long a changed key is held back when the sender has not pinned one. */
  holdMs?: number;
  /**
   * Keys the sender has approved, as address -> hex SHA3-256. An address listed
   * here is sealed to only while its key is that one: a change blocks it until
   * someone approves the new fingerprint, however long ago it happened.
   */
  approved?: Record<string, string>;
}

export interface ChainReader {
  head(): Promise<number>;
  blockTime(height: number): Promise<number>;
  kemKey(address: string): Promise<{ publicKey: Uint8Array; height: number } | null>;
  pqKey(address: string): Promise<Uint8Array | null>;
}

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function restChain(rest: string, rpc: string): ChainReader {
  const get = async (url: string): Promise<any> => {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return res.json();
  };
  return {
    head: async () => Number((await get(`${rpc}/status`)).result.sync_info.latest_block_height),
    blockTime: async (height) => {
      const time = Date.parse((await get(`${rpc}/header?height=${height}`)).result.header.time);
      if (!Number.isFinite(time)) throw new Error("no block time");
      return time;
    },
    kemKey: async (address) => {
      const body = await get(`${rest}/qorechain/pqc/v1/kem/${address}`);
      return body.found ? { publicKey: fromBase64(body.key.public_key), height: Number(body.key.registered_height) } : null;
    },
    pqKey: async (address) => {
      const body = await get(`${rest}/qorechain/pqc/v1/account/${address}`);
      return body.found ? fromBase64(body.account.public_key) : null;
    },
  };
}

export const keyFingerprint = (publicKey: Uint8Array): string => bytesToHex(sha3_256(publicKey));

/** A verified, incrementally updated copy of the log. Reuse one across calls. */
export class LogView {
  readonly state = new RuleState();
  private readonly follower: Follower;
  private pending: Promise<void> = Promise.resolve();

  constructor(source: LogSource | string, logId: string = TESTNET_LOG_ID) {
    this.follower = new Follower(typeof source === "string" ? httpSource(source) : source, logId);
  }

  get head() {
    return this.follower.head;
  }

  get entries(): readonly LogEntry[] {
    return this.follower.entries;
  }

  refresh(): Promise<void> {
    const next = this.pending.then(async () => {
      for (const { index, entry } of await this.follower.poll()) this.state.apply(index, entry);
    });
    this.pending = next.catch(() => {});
    return next;
  }

  /** The newest card logged for an address and key. */
  card(address: string, keySha3: string): RecipientCard | undefined {
    return this.entries.findLast((e): e is CardEntry => e.kind === "card" && e.address === address && e.kemKeySha3 === keySha3)?.card;
  }
}

export interface CheckContext {
  chainId: string;
  log: LogView;
  chain: ChainReader;
  policy?: Policy;
  now?: () => number;
}

export type Verdict =
  | { ok: true; address: string; keySha3: string; recipient: SealRecipient }
  | ({ ok: false; recipient?: SealRecipient } & Refusal);

async function refreshLog(ctx: CheckContext): Promise<Omit<Refusal, "address"> | null> {
  try {
    await ctx.log.refresh();
    const head = ctx.log.head!;
    const chainHead = await ctx.chain.head();
    const age = (ctx.now ?? Date.now)() - head.timestamp;
    if (chainHead - head.indexedHeight > MAX_LAG_BLOCKS || age > MAX_HEAD_AGE_MS) {
      return { code: "log-stale", reason: `the log is ${chainHead - head.indexedHeight} blocks behind the chain` };
    }
    return null;
  } catch (err) {
    return { code: "log-unverified", reason: `the log could not be verified: ${(err as Error).message}` };
  }
}

/** Decide whether one address can be sealed to right now. */
async function judge(ctx: CheckContext, address: string): Promise<Verdict> {
  const no = (code: RefusalCode, reason: string, extra: Partial<Refusal> & { recipient?: SealRecipient } = {}): Verdict =>
    ({ ok: false, address, code, reason, ...extra });

  const key = await ctx.chain.kemKey(address);
  if (!key) return no("no-key", "no encryption key is registered for this address");
  const keySha3 = keyFingerprint(key.publicKey);

  // The chain was read after the log; if it is newer, read the log once more.
  let status = ctx.log.state.status(address);
  const inLog = () => status.registered?.kemKeySha3 === keySha3 && status.registered.entry.height === key.height;
  if (!inLog()) {
    await ctx.log.refresh();
    status = ctx.log.state.status(address);
  }
  if (!inLog()) return no("not-in-log", "the key on chain is not the latest one the log has for this address", { keySha3 });

  const copiedFrom = status.copiedFrom;
  const copied = (extra: Partial<Refusal> & { recipient?: SealRecipient }) =>
    no("copied-key", `this key was first registered by ${copiedFrom}: what you seal here would be unreadable or reach that account instead`,
      { ...extra, firstHolder: copiedFrom! });
  const card = ctx.log.card(address, keySha3);
  // A copy is reported as a copy whether or not its holder bothered with a card.
  if (!card && copiedFrom) return copied({ keySha3 });
  if (!card) return no("unbound", "no signed recipient card in the log names this key", { keySha3 });
  const pqPublicKey = await ctx.chain.pqKey(address);
  if (!pqPublicKey) return no("unbound", "the account has no ML-DSA key to check its card with", { keySha3 });
  let recipient: SealRecipient;
  try {
    recipient = verifyRecipientCard({ card, chainId: ctx.chainId, address, mlkemPublicKey: key.publicKey, pqPublicKey });
  } catch (err) {
    return no("unbound", `the recipient card does not verify: ${(err as Error).message}`, { keySha3 });
  }

  const changedAt = status.changed ? { height: status.changed.height, txHash: status.changed.txHash } : undefined;
  const extra = { keySha3, changedAt, recipient };
  if (copiedFrom) return copied(extra);
  const approved = ctx.policy?.approved?.[address];
  if (approved !== undefined) {
    if (approved !== keySha3) return no("key-not-approved", "the key changed and nobody has approved the new one", extra);
  } else if (changedAt) {
    const holdMs = ctx.policy?.holdMs ?? DEFAULT_HOLD_MS;
    const until = (await ctx.chain.blockTime(changedAt.height)) + holdMs;
    if (until > (ctx.now ?? Date.now)()) return no("hold", "the key changed moments ago and is in its hold window", { ...extra, holdUntil: until });
  }
  return { ok: true, address, keySha3, recipient };
}

export async function checkRecipients(ctx: CheckContext, addresses: string[]): Promise<Verdict[]> {
  const logProblem = await refreshLog(ctx);
  if (logProblem) return addresses.map((address) => ({ ok: false, address, ...logProblem }));
  return Promise.all(
    addresses.map(async (address): Promise<Verdict> => {
      try {
        return await judge(ctx, address);
      } catch (err) {
        return { ok: false, address, code: "chain-unavailable", reason: `could not check: ${(err as Error).message}` };
      }
    }),
  );
}

export class SafeSealRefused extends Error {
  constructor(readonly refused: Refusal[]) {
    super(`safeSeal refused ${refused.map((r) => `${r.address} (${r.code}: ${r.reason})`).join("; ")}`);
    this.name = "SafeSealRefused";
  }
}

export interface SafeSealArgs extends CheckContext {
  purpose: string;
  recipients: { address: string }[];
  plaintext: Uint8Array;
  aad?: Uint8Array;
  /** "throw" (default) seals nothing if anyone is refused; "skip" seals to the rest. */
  onRefused?: "throw" | "skip";
  override?: Override[];
  onOverride?: (o: Override & { keySha3: string }) => void;
}

export interface SafeSealResult {
  /** Null when every recipient was refused. */
  envelope: Uint8Array | null;
  sealedTo: { address: string; keySha3: string }[];
  refused: Refusal[];
  overridden: (Override & { keySha3: string })[];
  logHead: { treeSize: number; rootHash: string } | null;
}

export async function safeSeal(args: SafeSealArgs): Promise<SafeSealResult> {
  const verdicts = await checkRecipients(args, args.recipients.map((r) => r.address));
  const targets: { address: string; keySha3: string; recipient: SealRecipient }[] = [];
  const refused: Refusal[] = [];
  const overridden: SafeSealResult["overridden"] = [];

  for (const verdict of verdicts) {
    if (verdict.ok) {
      targets.push(verdict);
      continue;
    }
    const { ok: _, recipient, ...refusal } = verdict;
    const override = args.override?.find((o) => o.address === refusal.address && o.code === refusal.code);
    // An override covers exactly the reason it names. Others still stand: for
    // instance a copied key may also be unapproved.
    if (override && recipient && OVERRIDABLE.includes(refusal.code)) {
      const record = { ...override, keySha3: refusal.keySha3! };
      overridden.push(record);
      console.warn(`safeSeal override: ${record.address} sealed despite ${record.code}: ${record.reason}`);
      args.onOverride?.(record);
      targets.push({ address: refusal.address, keySha3: refusal.keySha3!, recipient });
    } else {
      refused.push(refusal);
    }
  }
  if (refused.length && (args.onRefused ?? "throw") === "throw") throw new SafeSealRefused(refused);

  const head = args.log.head;
  return {
    envelope: targets.length
      ? seal({ chainId: args.chainId, purpose: args.purpose, recipients: targets.map((t) => t.recipient), plaintext: args.plaintext, aad: args.aad })
      : null,
    sealedTo: targets.map(({ address, keySha3 }) => ({ address, keySha3 })),
    refused,
    overridden,
    logHead: head ? { treeSize: head.treeSize, rootHash: head.rootHash } : null,
  };
}
