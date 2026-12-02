/**
 * Dana's team vault. Everything here runs in the browser: values are sealed with
 * safeSeal before they are stored, and the store (localStorage) only ever holds
 * ciphertext. Keys are the SYNTHETIC demo keys.
 */
import { envelopeFromText, envelopeToText, open } from "@qorechain/qoreseal";
import { sealToAddresses } from "@qorechain/qoreseal/network";
import {
  checkRecipients, entryLeafHash, keyFingerprint, LogView, restChain, rootHash, safeSeal, SafeSealRefused, type CheckContext, type Refusal, type Verdict,
} from "kagami-pq";
import { DEMO_PERSONAS, demoFingerprint, demoSealKeys, type DemoKeyLabel, type PersonaId } from "kagami-pq/demo";

import { allStale, untilFresh } from "./stale.js";
import { plainCode } from "./words.js";

export const CHAIN_ID = "qorechain-diana";
const PURPOSE = "kagami-vault";
export const MEMBERS: PersonaId[] = ["dana", "ade", "bea", "cole"];

const log = new LogView("/log");
const chain = restChain("/lcd", "/rpc");

export interface Secret {
  name: string;
  version: number;
  /** QoreSeal envelope in its text form: ciphertext only. */
  envelope: string | null;
  sealedTo: PersonaId[];
  skipped: { id: PersonaId; code: string; reason: string }[];
  sealedAt: string;
}

export interface Vault {
  members: { id: PersonaId; approved: string }[];
  secrets: Secret[];
  history: { at: string; text: string }[];
}

const STORE = "kagami-vault-v1";

/** The page shows a waiting line while a sealing call waits for the log to catch up. */
let waitingListener: (waiting: boolean) => void = () => {};
export const onLogWaiting = (listener: (waiting: boolean) => void) => {
  waitingListener = listener;
  return () => { waitingListener = () => {}; };
};
const fresh = <T extends { refused: { code: string }[] }>(attempt: () => Promise<T>) => untilFresh(attempt, (r) => allStale(r.refused), { onWaiting: (w) => waitingListener(w) });

/** Members are pinned to the keys Dana already trusts, not to whatever the chain says today. */
export const newVault = (): Vault => ({ members: MEMBERS.map((id) => ({ id, approved: demoFingerprint(id) })), secrets: [], history: [] });

export function loadVault(): Vault {
  try {
    return JSON.parse(localStorage.getItem(STORE)!) ?? newVault();
  } catch {
    return newVault();
  }
}
export const saveVault = (v: Vault) => localStorage.setItem(STORE, JSON.stringify(v));

const noted = (v: Vault, text: string): Vault => ({ ...v, history: [{ at: new Date().toLocaleTimeString(), text }, ...v.history].slice(0, 30) });

const idOf = (address: string): PersonaId => (Object.keys(DEMO_PERSONAS) as PersonaId[]).find((k) => DEMO_PERSONAS[k].address === address)!;
export const nameOf = (id: PersonaId) => DEMO_PERSONAS[id].name;

const context = (v: Vault): CheckContext => ({
  chainId: CHAIN_ID,
  log,
  chain,
  policy: { approved: Object.fromEntries(v.members.map((m) => [DEMO_PERSONAS[m.id].address, m.approved])) },
});

export async function checkAddresses(v: Vault, ids: PersonaId[]): Promise<Map<PersonaId, Verdict>> {
  const verdicts = await checkRecipients(context(v), ids.map((id) => DEMO_PERSONAS[id].address));
  return new Map(verdicts.map((verdict) => [idOf(verdict.address), verdict]));
}

export const logHead = () => log.head;

/** Recompute an anchored root from the entries this browser has verified. Null while it has too few. */
export const rootAt = (size: number): string | null =>
  log.entries.length < size ? null : rootHash(log.entries.map(entryLeafHash), size);

const skippedOf = (refused: Refusal[]) => refused.map((r) => ({ id: idOf(r.address), code: r.code, reason: r.reason }));

async function sealValue(v: Vault, name: string, value: string, version: number, onRefused: "skip" | "throw" = "skip"): Promise<Secret> {
  // Ask without throwing, so a stale log can be retried; "throw" is applied to what finally comes back.
  const result = await fresh(() => safeSeal({
    ...context(v),
    purpose: PURPOSE,
    recipients: v.members.map((m) => ({ address: DEMO_PERSONAS[m.id].address })),
    plaintext: new TextEncoder().encode(value),
    onRefused: "skip",
  }));
  if (onRefused === "throw" && result.refused.length > 0) throw new SafeSealRefused(result.refused);
  return {
    name,
    version,
    envelope: result.envelope ? envelopeToText(result.envelope) : null,
    sealedTo: result.sealedTo.map((r) => idOf(r.address)),
    skipped: skippedOf(result.refused),
    sealedAt: new Date().toLocaleTimeString(),
  };
}

/** Synthetic values with a version in them, so an old copy is recognisably old. */
export const syntheticValue = (name: string, version: number) => {
  const tag = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
  return name === "DATABASE_URL" ? `postgres://synthetic:${tag}@db.example.invalid/ledger?v=${version}` : `sk_synthetic_v${version}_${tag}`;
};

/** Seal a new value of one secret to every member who passes the checks. */
export async function rotate(v: Vault, name: string): Promise<Vault> {
  const version = (v.secrets.find((s) => s.name === name)?.version ?? 0) + 1;
  const secret = await sealValue(v, name, syntheticValue(name, version), version);
  // Nothing sealed means nothing changed: keep the old version.
  if (!secret.envelope) return noted(v, `${name}: nobody passed the checks, nothing was sealed`);
  const secrets = [...v.secrets.filter((s) => s.name !== name), secret].sort((a, b) => a.name.localeCompare(b.name));
  const skipped = secret.skipped.map((s) => `${nameOf(s.id)} (${plainCode(s.code)})`).join(", ");
  return noted({ ...v, secrets }, `${name} v${version} sealed to ${secret.sealedTo.map(nameOf).join(", ")}${skipped ? `; skipped ${skipped}` : ""}`);
}

/** Dana seals one new value to one person, with the vault's pinned keys. Refusals are returned, not thrown. */
export async function sealTo(v: Vault, id: PersonaId): Promise<{ secret: Secret | null; refused: Refusal[] }> {
  try {
    const secret = await sealValue({ ...v, members: v.members.filter((m) => m.id === id) }, "STRIPE_KEY", syntheticValue("STRIPE_KEY", 1), 1, "throw");
    return { secret: secret.envelope ? secret : null, refused: [] };
  } catch (err) {
    if (err instanceof SafeSealRefused) return { secret: null, refused: err.refused };
    throw err;
  }
}

/** What a sender with no pinned key would be told about any address. */
export async function checkAsStranger(address: string): Promise<Verdict> {
  return (await checkRecipients({ chainId: CHAIN_ID, log, chain }, [address]))[0]!;
}

const PERSONA_KEYS: DemoKeyLabel[] = ["own-0", "own-1"];

/** Try to open an envelope the way that person's device would: with the keys they hold. */
export function openAs(secret: Secret, who: PersonaId | "attacker"): { ok: boolean; text: string } {
  if (!secret.envelope) return { ok: false, text: "nothing sealed" };
  // "attacker" is Mallory: the keys they put on Cole's or Bea's account, and their own.
  const keys = who === "attacker"
    ? [demoSealKeys("cole", "attacker"), demoSealKeys("cole", "attacker-unbound"), demoSealKeys("bea", "attacker"), ...PERSONA_KEYS.map((l) => demoSealKeys("mallory", l))]
    : PERSONA_KEYS.map((l) => demoSealKeys(who, l));
  let error = "";
  for (const k of keys) {
    try {
      const plain = open({ chainId: CHAIN_ID, purpose: PURPOSE, envelope: envelopeFromText(secret.envelope), keys: k });
      return { ok: true, text: new TextDecoder().decode(plain) };
    } catch (err) {
      const code = (err as { code?: string }).code;
      error = code === "NOT_A_RECIPIENT" ? "not one of the recipients" : (code ?? (err as Error).message);
    }
  }
  return { ok: false, text: error };
}

/** Removing someone re-seals everything to the others. Dana opens each value to do it. */
export async function removeMember(v: Vault, id: PersonaId): Promise<Vault> {
  const next: Vault = { ...v, members: v.members.filter((m) => m.id !== id) };
  const secrets: Secret[] = [];
  for (const old of v.secrets) {
    const plain = openAs(old, "dana");
    if (!plain.ok) throw new Error(`Dana cannot open ${old.name}, so it cannot be re-sealed`);
    const secret = await sealValue(next, old.name, plain.text, old.version + 1);
    if (!secret.envelope) throw new Error(`nobody passed the checks for ${old.name}; nothing was changed`);
    secrets.push(secret);
  }
  return noted({ ...next, secrets }, `${nameOf(id)} removed and every secret re-sealed. They may have read the old values: rotate them.`);
}

export const approveKey = (v: Vault, id: PersonaId, keySha3: string): Vault =>
  noted(
    { ...v, members: v.members.map((m) => (m.id === id ? { ...m, approved: keySha3 } : m)) },
    `Dana approved ${nameOf(id)}'s new key ${keySha3.slice(0, 16)} after checking with them`,
  );

/**
 * What the official QoreSeal call does without the log: it takes the key on
 * chain and a card that verifies, which a thief with the account can produce.
 */
export async function sealWithoutLog(v: Vault, id: PersonaId): Promise<{ attackerReads: boolean; ownerReads: boolean; value: string }> {
  const address = DEMO_PERSONAS[id].address;
  await checkRecipients(context(v), [address]);
  const key = await chain.kemKey(address);
  const card = key && log.card(address, keyFingerprint(key.publicKey));
  if (!card) throw new Error("the key on chain has no card, so even plain QoreSeal's hybrid mode cannot seal to it");
  const value = syntheticValue("STRIPE_KEY", 99);
  const envelope = await sealToAddresses({
    rest: new URL("/lcd", location.href).href, chainId: CHAIN_ID, purpose: PURPOSE,
    recipients: [{ address, card }], plaintext: new TextEncoder().encode(value),
  });
  const secret: Secret = { name: "demo", version: 0, envelope: envelopeToText(envelope), sealedTo: [id], skipped: [], sealedAt: "" };
  return { attackerReads: openAs(secret, "attacker").ok, ownerReads: openAs(secret, id).ok, value };
}

/** Seal a short note to one address with nothing pinned: what a stranger's browser would do. Refusals are returned, not thrown. */
export async function sealNote(address: string, note: string): Promise<{ envelope: string | null; keySha3?: string; refused?: Refusal; head: { treeSize: number } | null }> {
  const result = await fresh(() => safeSeal({ chainId: CHAIN_ID, log, chain, purpose: "kagami-note", recipients: [{ address }], plaintext: new TextEncoder().encode(note), onRefused: "skip" }));
  return {
    envelope: result.envelope ? envelopeToText(result.envelope) : null,
    keySha3: result.sealedTo[0]?.keySha3 ?? result.refused[0]?.keySha3,
    refused: result.refused[0],
    head: result.logHead,
  };
}
