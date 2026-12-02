/**
 * The guided story at /demo: six steps, one action each. Everything shown comes
 * from a live response; the words are in copy.ts.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Verdict } from "kagami-pq";
import { DEMO_PERSONAS, demoFingerprint, type PersonaId } from "kagami-pq/demo";
import { CheckAddress } from "./CheckAddress.js";
import { COPY } from "./copy.js";
import { SEAL } from "./seal-copy.js";
import { progressLine } from "./progress.js";
import { openFeed } from "./feed.js";
import { Radar, type Blip } from "./Radar.js";
import { runR4, unreachableMessage } from "./r4.js";
import { sendDemo } from "./relay-client.js";
import { checkAddresses, logHead, onLogWaiting, MEMBERS, nameOf, newVault, openAs, rotate, sealTo, type Secret } from "./vault.js";
import { named, plainCode } from "./words.js";
import "./story.css";

const EVERYONE: PersonaId[] = [...MEMBERS, "mallory"];
const SECRETS = ["DATABASE_URL", "STRIPE_KEY"];
const TITLES = [COPY.keys.title, COPY.swap.title, COPY.seal.title, COPY.copy.title, COPY.vault.title, COPY.anchor.title];
const CONTEXT = [COPY.keys.context, COPY.swap.context, COPY.seal.context, COPY.copy.context, COPY.vault.context, COPY.anchor.context];
const BUTTONS = [COPY.keys.button, COPY.swap.button, COPY.seal.button, COPY.copy.button, COPY.vault.button, COPY.anchor.button];
/** The two steps that send an attack are red; the rest are not attacks. */
const ATTACK = new Set([1, 3]);

const fp = (hex: string) => hex.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");
const txUrl = (hash: string) => `https://explore.qore.network/tx/${hash}?network=testnet`;
const addressUrl = (address: string) => `https://explore.qore.network/address/${address}?network=testnet`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const getJson = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return res.json();
};

interface Alert { id: string; rule: string; address: string; message: string; txHash: string; height: number; at: number | null; blockTime?: number }
interface Outcome { tone: "good" | "bad"; headline: string; body?: ReactNode; detail?: ReactNode }

const Tx = ({ hash }: { hash: string }) => <a href={txUrl(hash)} target="_blank" rel="noreferrer">tx {hash.slice(0, 12)}…</a>;

function Access({ secret }: { secret: Secret }) {
  return (
    <ul className="access">
      {([...MEMBERS, "attacker"] as const).map((id) => {
        const can = openAs(secret, id).ok;
        const bad = id === "attacker" ? can : !can;
        return (
          <li key={id} className={bad ? "bad" : id === "attacker" ? "no" : "ok"}>
            {id === "attacker" ? "Mallory" : nameOf(id)} <b>{can ? "✓ can open" : "✗ cannot"}</b>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Wait until the checks (log and chain together) show the key we expect for someone. A signed card
 * reaches the log a moment after its transaction, so "no card yet" is not an answer either.
 */
async function verdictWhen(id: PersonaId, expected: string): Promise<Verdict> {
  let v: Verdict | undefined;
  for (let i = 0; i < 25; i++) {
    v = (await checkAddresses(newVault(), [id])).get(id)!;
    if (v.keySha3 === expected && (v.ok || !["not-in-log", "log-stale", "log-unverified", "chain-unavailable", "unbound"].includes(v.code))) return v;
    await pause(600);
  }
  throw new Error(`the checks have not caught up with ${nameOf(id)}'s key yet`);
}

export function Story() {
  const [step, setStep] = useState(0);
  const [outcomes, setOutcomes] = useState<(Outcome | undefined)[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verdicts, setVerdicts] = useState<Map<PersonaId, Verdict>>(new Map());
  const card = useRef<HTMLDivElement>(null);
  const forward = useRef<HTMLButtonElement>(null);
  /** Keep the thing to read, then the thing to press, on screen without a hunt. */
  const reveal = (el: () => HTMLElement | null, block: ScrollLogicalPosition) =>
    requestAnimationFrame(() => el()?.scrollIntoView({ block, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  /** Alerts as the monitor streams them, stamped on arrival. */
  const arrived = useRef<{ alert: Alert; at: number; missed: boolean }[]>([]);

  const refresh = useCallback(async () => {
    try {
      setVerdicts(await checkAddresses(newVault(), EVERYONE));
    } catch {
      // The radar keeps what it had; each step reports its own errors.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const closeFeed = openFeed<Alert>((alert, { missed }) => arrived.current.push({ alert, at: performance.now(), missed }));
    const stopWaiting = onLogWaiting((waiting) => setNote(waiting ? COPY.waitingLog : ""));
    return () => { closeFeed(); stopWaiting(); };
  }, [refresh]);

  /** The monitor's alert for one transaction: from the stream, or from its history if it was missed. */
  async function alertFor(txHash: string, rule: string) {
    for (let i = 0; i < 200; i++) {
      const live = arrived.current.find((a) => a.alert.txHash === txHash && a.alert.rule === rule);
      if (live) return live;
      await pause(100);
    }
    return null;
  }
  const lastAlert = async (id: PersonaId, rule: string): Promise<Alert | undefined> =>
    (await getJson(`/monitor/v1/alerts?address=${DEMO_PERSONAS[id].address}&limit=20`)).alerts.find((a: Alert) => a.rule === rule);

  /**
   * Steps 2 and 4: send an attack and time the monitor's alert for it. The result shows as soon as
   * the alert is in; the relay may still be confirming and filing the card, which later steps wait for.
   */
  async function attack(action: "swapbea" | "copycole", who: PersonaId, rule: "R1" | "R2", words: typeof COPY.swap | typeof COPY.copy) {
    const tapped = performance.now();
    const tappedAt = Date.now();
    let gotHash: (hash: string) => void = () => {};
    const hash = new Promise<string>((resolve) => (gotHash = resolve));
    let settled = false;
    const sending = sendDemo(action, (h) => {
      if (!settled) setNote(words.watching);
      gotHash(h);
    });
    // Whichever names the transaction first: the progress report, or the finished answer.
    const txHash = await Promise.race([hash, sending.then((sent) => sent.hash)]);
    if (!settled) setNote(words.watching);
    const live = txHash ? await Promise.race([alertFor(txHash, rule), sending.then(() => alertFor(txHash, rule))]) : null;
    // Keep listening for a late failure without leaving it unhandled.
    sending.catch((err) => setError((err as Error).message));
    const alert = live?.alert ?? (await lastAlert(who, rule));
    settled = true;
    setNote("");
    // Streamed alerts are timed on arrival. One fetched after the page was hidden is timed by when the
    // monitor raised it, counted from the tap; an alert from before the tap does not count.
    const raised = alert?.at ?? null;
    const seconds = live && !live.missed
      ? ((live.at - tapped) / 1000).toFixed(1)
      : raised !== null && raised >= tappedAt - 2000
        ? (Math.max(0, raised - tappedAt) / 1000).toFixed(1)
        : null;
    return { sent: !!txHash, alert, seconds };
  }

  const jobs: (() => Promise<Outcome>)[] = [
    async () => {
      const now = await checkAddresses(newVault(), EVERYONE);
      if (EVERYONE.some((id) => now.get(id)!.keySha3 !== demoFingerprint(id))) {
        setNote(COPY.keys.restoring);
        await sendDemo("reset");
        for (let i = 0; i < 25; i++) {
          const after = await checkAddresses(newVault(), EVERYONE);
          if (EVERYONE.every((id) => after.get(id)!.keySha3 === demoFingerprint(id))) break;
          await pause(600);
        }
      }
      const people: PersonaId[] = ["dana", "bea", "cole"];
      const checked = await checkAddresses(newVault(), people);
      const rows = await Promise.all(people.map(async (id) => {
        const v = checked.get(id)!;
        const { entries } = await getJson(`/log/v1/address/${DEMO_PERSONAS[id].address}`);
        const found = [...entries].reverse().find((e: any) => e.entry.kind === "kem-register" && e.entry.kemKeySha3 === v.keySha3);
        if (!found) throw new Error(`${nameOf(id)}'s current key is not in the log yet`);
        return { id, v, index: found.index as number, height: found.entry.height as number, tx: found.entry.txHash as string };
      }));
      const bad = rows.find((r) => !r.v.ok);
      const head = logHead()!;
      return {
        tone: bad ? "bad" : "good",
        headline: bad && !bad.v.ok ? COPY.keys.notOk(nameOf(bad.id), bad.v.reason) : COPY.keys.ok,
        body: <ul className="rows">{rows.map((r) => <li key={r.id}>{COPY.keys.row(nameOf(r.id), fp(r.v.keySha3!), r.index, r.height)}</li>)}</ul>,
        detail: (
          <>
            <p>{COPY.keys.head(head.treeSize, `${head.rootHash.slice(0, 16)}…`, head.indexedHeight)}</p>
            <ul>{rows.map((r) => <li key={r.id}>{nameOf(r.id)}: <Tx hash={r.tx} /></li>)}</ul>
          </>
        ),
      };
    },

    async () => {
      const { sent, alert, seconds } = await attack("swapbea", "bea", "R1", COPY.swap);
      return {
        tone: "bad",
        headline: !sent ? COPY.swap.already : seconds ? COPY.swap.flagged(seconds) : COPY.swap.silent,
        body: alert && <p>{COPY.swap.alert(named(alert.message))}</p>,
        detail: alert && (
          <>
            <p>{COPY.swap.tx(alert.height)} · <Tx hash={alert.txHash} /></p>
            {alert.at && alert.blockTime && <p>{COPY.swap.afterBlock(((alert.at - alert.blockTime) / 1000).toFixed(1))}</p>}
          </>
        ),
      };
    },

    async () => {
      const v = await verdictWhen("bea", demoFingerprint("bea", "attacker"));
      const { secret, refused } = await sealTo(newVault(), "bea");
      const why = refused[0];
      return {
        tone: secret ? "good" : "bad",
        headline: secret ? COPY.seal.sealed : COPY.seal.refused,
        body: why && <p>{COPY.seal.why(named(why.reason))}</p>,
        detail: (
          <>
            {why && <p>{COPY.seal.code(why.code)}</p>}
            <p>{COPY.seal.approved(fp(demoFingerprint("bea")))}</p>
            <p>{COPY.seal.onChain(fp(v.keySha3!))}</p>
          </>
        ),
      };
    },

    async () => {
      const { sent, alert, seconds } = await attack("copycole", "mallory", "R2", COPY.copy);
      const { secret } = await sealTo(newVault(), "cole");
      if (!secret) throw new Error("could not seal the test secret to Cole just now");
      const learnsNothing = openAs(secret, "cole").ok && !openAs(secret, "mallory").ok;
      return {
        tone: "bad",
        headline: !sent ? COPY.copy.already : seconds ? COPY.copy.flagged(seconds) : COPY.copy.silent,
        body: <p>{learnsNothing ? COPY.copy.learnsNothing : COPY.copy.leaked}</p>,
        detail: alert && (
          <>
            <p>{COPY.copy.tx(alert.height)} · <Tx hash={alert.txHash} /></p>
            <p>{COPY.copy.alert(named(alert.message))}</p>
          </>
        ),
      };
    },

    async () => {
      const v = await verdictWhen("bea", demoFingerprint("bea", "attacker"));
      let vault = newVault();
      for (const name of SECRETS) vault = await rotate(vault, name);
      const secret = vault.secrets.find((s) => s.name === "STRIPE_KEY");
      if (!secret) throw new Error("nothing could be sealed just now");
      const held = !secret.sealedTo.includes("bea");
      return {
        tone: held ? "good" : "bad",
        headline: held ? COPY.vault.held : COPY.vault.notHeld,
        body: (
          <>
            <Access secret={secret} />
            {held && <p>{COPY.vault.compare(fp(demoFingerprint("bea")), fp(v.keySha3!))}</p>}
          </>
        ),
        detail: <ul>{secret.skipped.map((s) => <li key={s.id}>{COPY.vault.skipped(nameOf(s.id), `${plainCode(s.code)}; ${named(s.reason)}`)}</li>)}</ul>,
      };
    },

    async () => {
      const { report, heads, contract, latestTime } = await runR4().catch((err) => {
        throw new Error(unreachableMessage(err) ?? (err as Error).message);
      });
      const latest = heads.at(-1);
      return {
        tone: report.ok ? "good" : "bad",
        headline: report.ok ? COPY.anchor.pass(report.anchors) : COPY.anchor.fail,
        body: (
          <>
            {latest && latestTime && <p>{COPY.anchor.latest(latest.treeSize, `${latestTime.toISOString().slice(0, 16).replace("T", " ")} UTC`)}</p>}
            {report.unanchored > 0 && <p>{COPY.anchor.newer(report.unanchored)}</p>}
          </>
        ),
        detail: (
          <>
            <ul>{[...report.checks, ...report.failures].map((line) => <li key={line}>{line}</li>)}</ul>
            <p><a href={addressUrl(contract)} target="_blank" rel="noreferrer">{COPY.anchor.contract} {contract.slice(0, 10)}…</a></p>
            <p>{COPY.anchor.outside}</p>
            <pre><code>{"git clone https://github.com/AjKadri/kagami-pq\ncd kagami-pq && pnpm install\npnpm --filter kagami-anchor check"}</code></pre>
          </>
        ),
      };
    },
  ];

  async function run(i: number) {
    setBusy(true);
    setError(null);
    setNote("");
    try {
      const outcome = await jobs[i]!();
      // Redoing a step makes the later ones stale.
      setOutcomes((all) => [...all.slice(0, i), outcome]);
      reveal(() => forward.current, "end");
      await refresh();
      setTimeout(() => void refresh(), 3000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setNote("");
      setBusy(false);
    }
  }

  const restart = () => {
    setOutcomes([]);
    setStep(0);
    setError(null);
    void refresh();
  };

  const blips: Blip[] = EVERYONE.map((id) => {
    const v = verdicts.get(id);
    // Against a fresh vault a restored key reads as "hold" for five minutes; only a different key is an alarm.
    const state: Blip["state"] = !v ? "wait" : v.ok ? "ok" : v.keySha3 === demoFingerprint(id) ? "hold" : "bad";
    return { id, name: nameOf(id), state, detail: !v ? "checking" : v.ok ? "ok" : plainCode(v.code) };
  });
  const outcome = outcomes[step];
  const busyLabel = [COPY.keys.busy, COPY.swap.busy, COPY.seal.busy, COPY.copy.busy, COPY.vault.busy, COPY.anchor.busy][step]!;

  return (
    <main>
      <header className="top">
        <a className="brand" href="/"><b aria-hidden="true" />KagamiPQ</a>
        <span className="pill">testnet demo</span>
        <a href="https://github.com/AjKadri/kagami-pq" target="_blank" rel="noreferrer">GitHub</a>
      </header>

      <section className="guided">
        <Radar blips={blips} />
        <div className="pitch">
          <h1>{COPY.title}</h1>
          <ol className="stepper" aria-label="Progress">
            {COPY.stepLabels.map((label, i) => (
              <li key={label} className={i === step ? "now" : outcomes[i] ? "past" : ""}>
                <button className="dot" onClick={() => { setStep(i); setError(null); }} disabled={busy || (i > 0 && !outcomes[i - 1])} aria-current={i === step ? "step" : undefined} aria-label={`Step ${i + 1}: ${label}`}>
                  <b>{i + 1}</b><span>{label}</span>
                </button>
              </li>
            ))}
          </ol>

          <div className="story" data-step={step + 1} ref={card}>
            <h2 className="step-title">{TITLES[step]}</h2>
            <p className="sentence">{CONTEXT[step]}</p>

            {!outcome && (
              <button className={`primary${ATTACK.has(step) ? "" : " calm"}`} onClick={() => run(step)} disabled={busy} aria-busy={busy}>
                {busy ? <><span className="spinner" aria-hidden="true" />{busyLabel}</> : <>{error ? COPY.tryAgain : BUTTONS[step]}<span className="arrow" aria-hidden="true">→</span></>}
              </button>
            )}
            {progressLine(note, !!outcome) && <p className="note-live" role="status">{progressLine(note, !!outcome)}</p>}
            {error && <p className="error" role="alert">{error === COPY.anchor.slow ? error : COPY.failed(error)}</p>}

            {outcome && (
              <div className={`panel ${outcome.tone}`} role="status">
                <p className="verdict">{outcome.headline}</p>
                {outcome.body}
                {outcome.detail && (
                  <details className="tech">
                    <summary>{COPY.detail}</summary>
                    {outcome.detail}
                  </details>
                )}
              </div>
            )}
            {outcome && step < TITLES.length - 1 && (
              <button className="primary calm" ref={forward} onClick={() => { setStep(step + 1); setError(null); reveal(() => card.current, "start"); }}>
                {COPY.next(step + 2)}<span className="arrow" aria-hidden="true">→</span>
              </button>
            )}
            {outcome && step === TITLES.length - 1 && <p className="finished">{COPY.finished} <a href="/seal">{SEAL.storyLink}</a></p>}
          </div>

          <div className="links">
            <button className="tertiary" onClick={restart} disabled={busy}>{COPY.restart}</button>
            <a className="btn tertiary" href="/demo?free">{COPY.freePlay}</a>
            <a className="btn tertiary" href="/seal">{SEAL.nav}</a>
          </div>
          <p className="synthetic">{COPY.disclaimer}</p>
        </div>
      </section>

      <CheckAddress />
    </main>
  );
}
