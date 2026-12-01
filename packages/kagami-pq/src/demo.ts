/**
 * SYNTHETIC DEMO DATA. The personas are fictional, and their encryption seeds
 * are derived from public strings on purpose, so the browser demo can show who
 * can open what. Never use this derivation for anything real: anyone can
 * compute these private keys.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { sealKeysFromSeed, type SealKeyPair } from "@qorechain/qoreseal";
import { keyFingerprint } from "./safe-seal.js";

export const DEMO_PERSONAS = {
  dana: { name: "Dana", role: "Infrastructure lead (vault admin)", address: "qor1kgvrt439p058pvfvvzgtwd2uw3z9979sxw66mk" },
  ade: { name: "Ade", role: "Staff engineer", address: "qor1yrsgvywtgjzqgku02au0gs8l4qhqu4kh06nzj5" },
  bea: { name: "Bea", role: "Staff engineer", address: "qor172w7rdvud2eukc64ky0y67zhdhkdzhqy2ktljl" },
  cole: { name: "Cole", role: "Contractor", address: "qor10r8dwnh9fa56qzke4qrltkcqse9amh6k50k35k" },
  mallory: { name: "Mallory", role: "Outsider", address: "qor1c66l0pj8rewvdfkpyplta4n65thy47v829tv9c" },
} as const;

export type PersonaId = keyof typeof DEMO_PERSONAS;

/** own-0: the persona's usual key. own-1: the one they make after recovering. attacker*: the thief's. */
export type DemoKeyLabel = "own-0" | "own-1" | "attacker" | "attacker-unbound";

export const demoSealKeys = (who: PersonaId, label: DemoKeyLabel = "own-0"): SealKeyPair =>
  sealKeysFromSeed(sha256(utf8ToBytes(`kagami-pq synthetic demo seed|${who}|${label}`)));

export const demoFingerprint = (who: PersonaId, label: DemoKeyLabel = "own-0"): string =>
  keyFingerprint(demoSealKeys(who, label).mlkemPublicKey);
