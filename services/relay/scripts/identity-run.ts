/**
 * M1 check: one fresh identity goes through everything the page will do, using the same calls as the page
 * (apps/web/src/identity/chain.ts). Prints every transaction hash and the timing.
 * Run: pnpm --filter relay exec tsx scripts/identity-run.ts
 */
import { open } from "@qorechain/qoreseal";
import { LogView, restChain, safeSeal } from "kagami-pq";
import { accountFrom, balanceUqor, cardFor, CHAIN_ID, newMnemonic, publishCard, REST, registerKemKey, registerPqcKey } from "../../../apps/web/src/identity/chain.js";
import { sendFrom, FAUCET_PATH } from "../src/faucet.js";

const SITE = process.env.SITE ?? "https://kagami.ajkadri.dev";
const FUND_UQOR = BigInt(process.env.FUND_UQOR ?? "250000");
const t0 = Date.now();
const at = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const say = (line: string) => console.log(`${at().padStart(8)}  ${line}`);

const log = new LogView(`${SITE}/log`);
const chain = restChain(REST, "https://rpc-testnet.qore.host");
const seal = async (address: string, plaintext: Uint8Array) => {
  // The page waits 3 s and retries a log that is behind, up to 3 times.
  for (let i = 0; ; i++) {
    const r = await safeSeal({ chainId: CHAIN_ID, log, chain, purpose: "kagami-note", recipients: [{ address }], plaintext, onRefused: "skip" });
    if (!(r.refused.length && r.refused.every((x) => x.code === "log-stale")) || i >= 3) return r;
    say(`log behind (${r.refused[0]!.reason}); waiting 3 s`);
    await new Promise((res) => setTimeout(res, 3000));
  }
};

const account = await accountFrom(newMnemonic());
say(`1. new identity ${account.address}`);

const funded = await sendFrom(FAUCET_PATH, account.address, FUND_UQOR);
say(`2. funded ${Number(FUND_UQOR) / 1e6} QOR from the faucet: tx ${funded.hash} (block ${funded.height}); balance ${Number(await balanceUqor(account.address)) / 1e6} QOR`);

const pqc = await registerPqcKey(account);
say(`3. ML-DSA key registered with proof of possession: tx ${pqc.hash} (block ${pqc.height})`);

const kem = await registerKemKey(account, account.keys.mlkemPublicKey);
say(`4. ML-KEM key registered: tx ${kem.hash} (block ${kem.height})`);

await publishCard(`${SITE}/log`, cardFor(account, account.keys));
say("5. signed card accepted by the log");

const note = new TextEncoder().encode("hello from a fresh identity");
const sealed = await seal(account.address, note);
if (!sealed.envelope) throw new Error(`safeSeal refused: ${JSON.stringify(sealed.refused)}`);
say(`6. safeSeal sealed to itself: ${sealed.envelope.length} bytes, log head ${sealed.logHead?.treeSize}`);
const opened = new TextDecoder().decode(open({ chainId: CHAIN_ID, purpose: "kagami-note", envelope: sealed.envelope, keys: account.keys }));
say(`7. opened with the identity's key: "${opened}"`);
if (opened !== "hello from a fresh identity") throw new Error("decrypted text differs");

const pressed = Date.now();
let hash = "";
const thief = await registerKemKey(account, account.thiefKeys.mlkemPublicKey, (h) => (hash = h));
say(`8. takeover: thief key registered: tx ${thief.hash} (block ${thief.height})`);

let alert: { rule: string; txHash: string; at: number; message: string } | undefined;
for (let i = 0; i < 60 && !alert; i++) {
  const { alerts } = (await (await fetch(`${SITE}/monitor/v1/alerts?address=${account.address}&limit=20`)).json()) as { alerts: typeof alert[] & any[] };
  alert = alerts.find((a: any) => a.rule === "R1" && a.txHash === thief.hash);
  if (!alert) await new Promise((r) => setTimeout(r, 500));
}
if (!alert) throw new Error("the monitor did not flag the takeover");
say(`9. monitor alert ${alert.rule} for this address, ${((alert.at - pressed) / 1000).toFixed(1)} s after the press: ${alert.message}`);

const after = await seal(account.address, note);
if (after.envelope) throw new Error("safeSeal still sealed to the taken-over account");
say(`10. sealing to it now refuses: ${after.refused[0]!.code}: ${after.refused[0]!.reason}`);
say("M1 PASS");
