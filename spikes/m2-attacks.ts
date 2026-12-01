/** M2 acceptance: scripted swap and copy attacks on testnet are each flagged; time-to-alert measured. */
import { writeFileSync } from "node:fs";
import { deriveSealKeys } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/sdk";
import { loadAccount } from "./lib/accounts.js";
import { getJson, REST, RPC } from "./lib/chain.js";
import { persona, registerKem } from "./lib/kem.js";
import { submitCard } from "./m2-cards.js";

const MONITOR = process.env.MONITOR_URL ?? "http://127.0.0.1:8788";
const RUNS = Number(process.env.RUNS ?? 10);

/** Every alert the feed delivers, stamped on arrival. */
const received: { alert: any; at: number }[] = [];
const feed = await fetch(`${MONITOR}/v1/feed`);
void (async () => {
  let buffer = "";
  for await (const chunk of feed.body!.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    for (let end; (end = buffer.indexOf("\n\n")) >= 0; buffer = buffer.slice(end + 2)) {
      const data = buffer.slice(0, end).split("\n").find((l) => l.startsWith("data: "));
      if (data) received.push({ alert: JSON.parse(data.slice(6)), at: Date.now() });
    }
  }
})();

async function waitFor(rule: string, txHash: string) {
  for (let i = 0; i < 600; i++) {
    const hit = received.find((r) => r.alert.rule === rule && r.alert.txHash === txHash);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no ${rule} alert for ${txHash} within 30 s`);
}

interface Result { attack: "swap" | "copy"; run: number; rule: string; address: string; txHash: string; height: number; msFromSubmit: number; msFromBlockTime: number; alsoRaised: string[] }
const results: Result[] = [];

async function measure(attack: Result["attack"], run: number, rule: string, who: Awaited<ReturnType<typeof persona>>, key: Uint8Array) {
  const submitted = Date.now();
  const tx = await registerKem(who, key);
  if (tx.code !== 0) throw new Error(`tx ${tx.hash} failed: ${tx.rawLog}`);
  const hit = await waitFor(rule, tx.hash);
  const { result } = await getJson(`${RPC}/header?height=${tx.height}`);
  const row: Result = {
    attack, run, rule, address: who.native.address, txHash: tx.hash, height: tx.height,
    msFromSubmit: hit.at - submitted,
    msFromBlockTime: hit.at - Date.parse(result.header.time),
    alsoRaised: received.filter((r) => r.alert.txHash === tx.hash && r.alert.rule !== rule).map((r) => r.alert.rule),
  };
  results.push(row);
  console.log(`${attack} ${String(run).padStart(2)}: ${rule} ${row.msFromSubmit} ms after submit, ${row.msFromBlockTime} ms after block ${row.height}, also [${row.alsoRaised}] ${row.txHash}`);
}

// Swap: Cole's account (taken over) registers a new key. Odd runs swap, even runs swap back.
const cole = await persona("cole");
for (let run = 1; run <= RUNS; run++) {
  await measure("swap", run, "R1", cole, deriveSealKeys({ mnemonic: cole.mnemonic, index: run % 2 }).mlkemPublicKey);
  if (run === 1) {
    const status = await getJson(`${MONITOR}/v1/status/${cole.native.address}`);
    console.log("cole after the first swap:", { bound: status.bound, holdSecondsLeft: Math.round((status.holdUntil - Date.now()) / 1000), changedAt: status.changed.height });
  }
}
// An odd RUNS would leave the attacker's key in place: put Cole's own key back.
if (RUNS % 2 === 1) await registerKem(cole, deriveSealKeys({ mnemonic: cole.mnemonic }).mlkemPublicKey);

// Copy: Mallory registers Bea's public key, read from the chain like any attacker would.
const mallory = await persona("mallory");
const beaAddress = (await loadAccount("bea")).native.address;
const beaKey = (await fetchKemKey({ rest: REST, address: beaAddress })).key!.publicKey;
for (let run = 1; run <= RUNS; run++) {
  const reset = await registerKem(mallory, deriveSealKeys({ mnemonic: mallory.mnemonic }).mlkemPublicKey);
  if (reset.code !== 0) throw new Error("could not reset Mallory");
  await measure("copy", run, "R2", mallory, beaKey);
}

const status = await getJson(`${MONITOR}/v1/status/${mallory.native.address}`);
console.log("mallory:", { copiedFromBea: status.copiedFrom === beaAddress, bound: status.bound });
console.log("a card naming a key that is not registered:", await submitCard("cole", 1));

const stats = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return { runs: s.length, min: s[0], median: s[Math.floor(s.length / 2)], max: s.at(-1) };
};
const summary = Object.fromEntries(
  (["swap", "copy"] as const).map((a) => {
    const rows = results.filter((r) => r.attack === a);
    return [a, { msFromSubmit: stats(rows.map((r) => r.msFromSubmit)), msFromBlockTime: stats(rows.map((r) => r.msFromBlockTime)) }];
  }),
);
console.log(JSON.stringify(summary, null, 2));
writeFileSync(
  process.env.OUT ?? new URL("../docs/m2-latency.json", import.meta.url),
  JSON.stringify({ measuredAt: new Date().toISOString(), measuredFrom: process.env.MEASURED_FROM, monitor: MONITOR, summary, results }, null, 2) + "\n",
);
const pass = results.length === RUNS * 2 && status.copiedFrom === beaAddress;
console.log(pass ? "M2 PASS" : "M2 FAIL");
process.exit(pass ? 0 : 1);
