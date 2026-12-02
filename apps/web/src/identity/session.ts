/** Binds the journey to the real chain, faucet, log and monitor. Loaded only when the section opens. */
import { envelopeFromText, open } from "@qorechain/qoreseal";
import { keyFingerprint } from "kagami-pq";
import { sealNote } from "../vault.js";
import { accountFrom, balanceUqor, cardFor, chainKey, CHAIN_ID, publishCard, registerKemKey, registerPqcKey } from "./chain.js";
import { alertFor, secondsSince, setup, type AlertLike, type Deps, type SetupStep } from "./flow.js";

const PURPOSE = "kagami-note";

async function postFaucet(address: string): Promise<{ hash: string; already: boolean }> {
  const res = await fetch("/relay/v1/faucet", { method: "POST", body: JSON.stringify({ address }), signal: AbortSignal.timeout(60_000) });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; hash?: string; already?: boolean };
  if (!res.ok || !body.ok) throw new Error(body.error ?? `the faucet answered HTTP ${res.status}`);
  return { hash: body.hash!, already: !!body.already };
}

export async function openSession(mnemonic: string) {
  const account = await accountFrom(mnemonic);
  const deps: Deps = {
    fund: postFaucet,
    balanceUqor,
    registerPqcKey: () => registerPqcKey(account),
    chainKeyId: async () => {
      const key = await chainKey(account.address);
      return key ? keyFingerprint(key) : null;
    },
    ownKeyId: () => keyFingerprint(account.keys.mlkemPublicKey),
    registerKem: () => registerKemKey(account, account.keys.mlkemPublicKey),
    publishCard: () => publishCard("/log", cardFor(account, account.keys)),
  };
  return {
    address: account.address,
    runSetup: (onStep: (step: SetupStep) => void) => setup(deps, account.address, onStep),
    seal: (note: string) => sealNote(account.address, note),
    openEnvelope: (text: string) => new TextDecoder().decode(open({ chainId: CHAIN_ID, purpose: PURPOSE, envelope: envelopeFromText(text), keys: account.keys })),
    /** Register a thief's key on this account and time the monitor's alert for that transaction. */
    async takeover() {
      const pressedAt = Date.now();
      const tx = await registerKemKey(account, account.thiefKeys.mlkemPublicKey);
      const alert = await alertFor(tx.hash, "R1", async () => {
        const res = await fetch(`/monitor/v1/alerts?address=${account.address}&limit=20`);
        return ((await res.json()) as { alerts: AlertLike[] }).alerts;
      });
      return { hash: tx.hash, seconds: secondsSince(pressedAt, alert?.at ?? null), message: alert?.message ?? null };
    },
  };
}
export type Session = Awaited<ReturnType<typeof openSession>>;
export { newMnemonic } from "./chain.js";
