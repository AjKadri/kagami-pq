/** The demo's scripted events. Each is idempotent: if the chain already shows the result, nothing is sent. */
import { DEMO_PERSONAS, demoSealKeys, type DemoKeyLabel, type PersonaId } from "kagami-pq/demo";
import type { DemoChain } from "./chain.js";

export interface Step {
  persona: PersonaId;
  what: string;
  /** Absent when nothing needed sending. */
  tx?: { hash: string; height: number };
}

export const ACTIONS = ["swap", "unbound", "copy", "recover", "reset"] as const;
export type Action = (typeof ACTIONS)[number];

export type OnSent = (persona: PersonaId, hash: string) => void;

/** What each demo key is, in words fit to show. */
const KEY_WORDS: Record<DemoKeyLabel, string> = {
  "own-0": "their usual key",
  "own-1": "a new key of their own",
  attacker: "the thief's key",
  "attacker-unbound": "the thief's key without a signed card",
};

async function setKey(chain: DemoChain, who: PersonaId, label: DemoKeyLabel, card: boolean, onSent: OnSent): Promise<Step> {
  const keys = demoSealKeys(who, label);
  const current = await chain.currentKey(who);
  const same = current !== null && Buffer.from(current.publicKey).equals(Buffer.from(keys.mlkemPublicKey));
  const tx = same ? undefined : await chain.register(who, keys.mlkemPublicKey, (hash) => onSent(who, hash));
  // Submitting a card the log already holds is a no-op there.
  if (card) await chain.submitCard(who, keys);
  const name = DEMO_PERSONAS[who].name;
  return { persona: who, what: same ? `${name} already has ${KEY_WORDS[label]}` : `${name}'s account registered ${KEY_WORDS[label]}`, tx };
}

export async function runAction(chain: DemoChain, action: Action, onSent: OnSent = () => {}): Promise<Step[]> {
  switch (action) {
    case "swap":
      // Someone who controls the account can sign a valid card too, so we do.
      return [await setKey(chain, "cole", "attacker", true, onSent)];
    case "unbound":
      return [await setKey(chain, "cole", "attacker-unbound", false, onSent)];
    case "recover":
      return [await setKey(chain, "cole", "own-1", true, onSent)];
    case "copy": {
      const bea = await chain.currentKey("bea");
      if (!bea) throw new Error("Bea has no key to copy");
      const mine = await chain.currentKey("mallory");
      if (mine?.sha3 === bea.sha3) return [{ persona: "mallory", what: "Mallory already holds a copy of Bea's key" }];
      return [{ persona: "mallory", what: "Mallory registered a copy of Bea's public key", tx: await chain.register("mallory", bea.publicKey, (hash) => onSent("mallory", hash)) }];
    }
    case "reset": {
      const steps: Step[] = [];
      for (const who of ["dana", "ade", "bea", "cole"] as const) steps.push(await setKey(chain, who, "own-0", true, onSent));
      steps.push(await setKey(chain, "mallory", "own-0", true, onSent));
      return steps;
    }
  }
}
