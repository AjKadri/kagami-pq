import { useCallback, useEffect, useRef, useState } from "react";
import type { Verdict } from "kagami-pq";
import { DEMO_PERSONAS, demoFingerprint, type PersonaId } from "kagami-pq/demo";
import { Anchor } from "./Anchor.js";
import { CheckAddress } from "./CheckAddress.js";
import { COPY } from "./copy.js";
import "./story.css";
import { Radar, type Blip } from "./Radar.js";
import { named, plainCode } from "./words.js";
import {
  approveKey, checkAddresses, loadVault, logHead, MEMBERS, nameOf, newVault, openAs, removeMember, rotate,
  saveVault, sealWithoutLog, type Vault,
} from "./vault.js";

// Without ?network=testnet the explorer looks on mainnet.
const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash}?network=testnet`;
/** The relay puts the hash in its message when a transaction lands in a block but fails. */
const failedTx = (message: string) => /tx ([0-9A-F]{64}) failed/.exec(message)?.[1];
const SECRETS = ["DATABASE_URL", "STRIPE_KEY"];
const WATCHED = [...MEMBERS, "mallory" as const];
const fp = (hex: string) => hex.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");
const who = (address: string) => WATCHED.find((id) => DEMO_PERSONAS[id].address === address);

const RULE: Record<string, string> = { R1: "key changed", R2: "copied key", R3: "no signed card" };

interface Alert { id: string; rule: string; address: string; message: string; txHash: string; height: number; at: number | null; resolved?: boolean }

const ATTACKS = [
  { id: "swap", title: "Swap Cole's key", note: "Mallory, with Cole's account, registers their own key and signs a card for it." },
  { id: "copy", title: "Copy Bea's key", note: "Mallory registers Bea's public key as their own." },
  { id: "unbound", title: "Add an unsigned key", note: "Cole's account registers a key with no signed card." },
] as const;

/** Who can open a secret, found by really trying with each person's keys. */
function Access({ secret }: { secret: Vault["secrets"][number] }) {
  return (
    <ul className="access" aria-label={`Who can open ${secret.name}`}>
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
 * Whose card an action changes, the key the chain should show once it has
 * happened, and how to say what happened and what KagamiPQ did about it.
 */
const TARGET: Record<string, { id: PersonaId; key: string; event: string; code: string; response: string }> = {
  swap: {
    id: "cole", key: demoFingerprint("cole", "attacker"), event: "Mallory swapped Cole's key",
    code: "key-not-approved", response: "KagamiPQ blocked Cole (needs Dana's approval)",
  },
  copy: {
    id: "mallory", key: demoFingerprint("bea", "own-0"), event: "Mallory copied Bea's key",
    code: "copied-key", response: "KagamiPQ refuses to seal to Mallory",
  },
  unbound: {
    id: "cole", key: demoFingerprint("cole", "attacker-unbound"), event: "Cole's new key has no signed card",
    code: "unbound", response: "blocked",
  },
  recover: {
    id: "cole", key: demoFingerprint("cole", "own-1"), event: "Cole took the account back with a new key",
    code: "key-not-approved", response: "still blocked until Dana approves it",
  },
};
/** Codes that mean "still catching up", not an answer. */
const UNSETTLED = ["not-in-log", "log-stale", "log-unverified", "chain-unavailable"];

/** What happened after a tap, shown under the button that was tapped. */
interface Result {
  text: string;
  tone: "pending" | "bad" | "good";
  tx?: string;
  /** The block in which the chain accepted `tx` (code 0). The relay checks this itself. */
  height?: number;
  unsent?: boolean;
}

function Outcome({ result }: { result?: Result }) {
  if (!result) return null;
  return (
    <p className={`outcome ${result.tone}`} role="status">
      <strong>{result.text}</strong>
      {result.height && <span> · succeeded in block {result.height}</span>}
      {result.tx && <> · <a href={EXPLORER_TX(result.tx)} target="_blank" rel="noreferrer">tx {result.tx.slice(0, 12)}…</a></>}
      {result.unsent && <span> · already done earlier, nothing new sent</span>}
    </p>
  );
}

/** Ask until the checks have seen the new key: the chain read and the log can lag the transaction by a moment. */
async function verdictAfter(vault: Vault, action: string): Promise<Result> {
  const { id, key, event, code, response } = TARGET[action]!;
  for (let i = 0; i < 20; i++) {
    const v = (await checkAddresses(vault, [id])).get(id)!;
    if (v.keySha3 === key && (v.ok || !UNSETTLED.includes(v.code))) {
      if (v.ok) return { tone: "good", text: `${event} → the vault would seal to ${nameOf(id)}` };
      return { tone: "bad", text: `${event} → ${v.code === code ? response : `KagamiPQ blocked ${nameOf(id)} (${plainCode(v.code)})`}` };
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return { tone: "bad", text: `${event} → the checks have not caught up yet; see ${nameOf(id)} in the member list` };
}

export function App() {
  const [vault, setVault] = useState<Vault>(loadVault);
  const [verdicts, setVerdicts] = useState<Map<PersonaId, Verdict>>(new Map());
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<PersonaId | null>(null);
  const [typed, setTyped] = useState("");
  const [reader, setReader] = useState<PersonaId | "attacker">("bea");
  const [recovered, setRecovered] = useState(() => localStorage.getItem("kagami-cole-recovered") === "1");
  /** Set once new secrets are sealed after an approval: the older ones still leave Cole out. */
  const [resealed, setResealed] = useState(false);
  const [approvingIn, setApprovingIn] = useState<"extras" | "details">("details");
  const [comparison, setComparison] = useState<string | null>(null);
  const vaultRef = useRef(vault);
  vaultRef.current = vault;

  const update = (next: Vault) => {
    saveVault(next);
    vaultRef.current = next;
    setVault(next);
  };

  const refresh = useCallback(async () => {
    try {
      setVerdicts(await checkAddresses(vaultRef.current, WATCHED));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 15_000);
    const mine = (a: Alert) => who(a.address) !== undefined;
    void fetch("/monitor/v1/alerts?limit=1000")
      .then((r) => r.json())
      .then((body) => setAlerts((live) => [...live, ...(body.alerts as Alert[]).filter((a) => mine(a) && !a.resolved).slice(0, 8)].slice(0, 12)))
      .catch(() => setError("the monitor is not reachable"));
    const feed = new EventSource("/monitor/v1/feed");
    feed.addEventListener("alert", (event) => {
      const alert = JSON.parse((event as MessageEvent).data) as Alert;
      if (!mine(alert)) return;
      setAlerts((list) => [alert, ...list.filter((a) => a.id !== alert.id)].slice(0, 12));
      void refresh();
    });
    return () => {
      clearInterval(timer);
      feed.close();
    };
  }, [refresh]);

  /** Run one thing at a time, and show what went wrong instead of guessing. */
  async function act(label: string, job: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await job();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Send one scripted transaction and report what the checks say once it is in a block. */
  async function send(action: string, show: (result: Result) => void): Promise<Result> {
    show({ tone: "pending", text: "Sending…" });
    const id = crypto.randomUUID();
    // Link the transaction as soon as the node has it, without waiting for the block.
    let watching = true;
    const watch = setInterval(() => {
      void fetch(`/relay/v1/progress?id=${id}`)
        .then((r) => r.json())
        .then(({ sent }) => {
          const last = sent?.at(-1);
          if (last && watching) show({ tone: "pending", text: "Sent, waiting for the block", tx: last.hash });
        })
        .catch(() => {});
    }, 500);
    let outcome: Result;
    try {
      const res = await fetch(`/relay/v1/demo/${action}?id=${id}`, { method: "POST" });
      const body = await res.json().catch(() => ({ error: `the relay answered HTTP ${res.status}` }));
      watching = false;
      if (!body.ok) throw new Error(body.error);
      const sent: { hash: string; height: number } | undefined = body.steps.filter((s: any) => s.tx).at(-1)?.tx;
      const tx = sent?.hash;
      const height = sent?.height;
      const wasRecovered = action === "recover" ? true : action === "reset" || action === "swap" || action === "unbound" ? false : recovered;
      setRecovered(wasRecovered);
      localStorage.setItem("kagami-cole-recovered", wasRecovered ? "1" : "0");
      if (action === "reset") {
        update(newVault());
        outcome = { tone: "good", text: "Demo reset → everyone is back on their usual key and this vault is empty", tx, height, unsent: !tx };
      } else {
        show({ tone: "pending", text: "Checking", tx, height });
        outcome = { ...(await verdictAfter(vaultRef.current, action)), tx, height, unsent: !tx };
      }
    } catch (err) {
      const message = (err as Error).message;
      const tx = failedTx(message);
      outcome = { tone: "bad", text: tx ? "The transaction failed on chain, so nothing changed" : `Did not work: ${message}`, tx };
    } finally {
      watching = false;
      clearInterval(watch);
    }
    show(outcome);
    return outcome;
  }

  /** The chain accepted it (or already showed it): not an error from the relay or the chain. */
  const landed = (r: Result) => !!r.height || !!r.unsent;

  const relay = (action: string) =>
    act(action, async () => {
      // An earlier "demo reset" line would contradict whatever happens next, so it goes.
      await send(action, (result) => setResults(({ reset, ...all }) => ({ ...all, [action]: result })));
    });

  const compare = () =>
    act("compare", async () => {
      const r = await sealWithoutLog(vaultRef.current, "cole");
      setComparison(r.attackerReads
        ? "Sealed by address alone, with no log check: the new value went to the thief's key, and Mallory can read it."
        : `Sealed by address alone: ${r.ownerReads ? "only Cole can read it" : "neither Cole's usual keys nor Mallory can read it"}.`);
    });

  const startOver = () =>
    act("reset", async () => {
      setResults({});
      setComparison(null);
      setApproving(null);
      setResealed(false);
      await send("reset", (result) => setResults({ reset: result }));
    });

  const sealAll = (names: string[]) =>
    act("seal", async () => {
      let next = vaultRef.current;
      for (const name of names) next = await rotate(next, name);
      update(next);
    });

  const colesOwn = demoFingerprint("cole", recovered ? "own-1" : "own-0");
  const approvalKey = approving ? (verdicts.get(approving) as { keySha3?: string } | undefined)?.keySha3 : undefined;
  const typedMatches = !!approvalKey && typed.replace(/\s/g, "").length >= 8 && approvalKey.startsWith(typed.replace(/\s/g, "").toLowerCase());
  const head = logHead();
  const secret = vault.secrets.find((s) => s.name === "STRIPE_KEY");
  const working = (label: string) => busy === label;
  const spinner = <span className="spinner" aria-hidden="true" />;

  const approvePanel = (where: "extras" | "details") => approving && approvingIn === where && (
    <div className="approve">
      <h3>Approve {nameOf(approving)}'s new key?</h3>
      <p>Call {nameOf(approving)} on a channel Mallory does not control and ask them to read the first 8 characters of their key fingerprint.</p>
      <p>Key on chain: <code>{approvalKey ? fp(approvalKey) : "…"}</code></p>
      {approving === "cole" && <p className="device">Cole's own device says: <code>{fp(colesOwn)}</code></p>}
      <label>What {nameOf(approving)} read to you <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="first 8 characters" /></label>
      {typed.replace(/\s/g, "").length >= 8 && !typedMatches && <p className="error">That does not match the key on chain. Do not approve: someone else may hold it.</p>}
      <div className="buttons">
        <button disabled={!typedMatches || !!busy} onClick={() => { update(approveKey(vaultRef.current, approving, approvalKey!)); setApproving(null); void refresh(); }}>Approve this key</button>
        <button className="quiet" onClick={() => setApproving(null)}>Cancel</button>
      </div>
    </div>
  );
  const coleVerdict = verdicts.get("cole");
  const coleNeedsApproval = !!coleVerdict && !coleVerdict.ok && coleVerdict.code === "key-not-approved";
  const coleApproved = !!coleVerdict && coleVerdict.ok && vault.members.some((m) => m.id === "cole" && m.approved !== demoFingerprint("cole"));

  /** One look at someone's status, for their card and their dot on the radar. */
  const look = (v: Verdict | undefined): { state: Blip["state"]; label: string } =>
    !v ? { state: "wait", label: "checking" }
      : v.ok ? { state: "ok", label: "ok" }
      : { state: v.code === "hold" ? "hold" : "bad", label: plainCode(v.code) };
  const blips: Blip[] = WATCHED.map((id) => {
    const { state, label } = look(verdicts.get(id));
    return { id, name: nameOf(id), state, detail: label };
  });
  const mallory = verdicts.get("mallory");

  return (
    <main>
      <header className="top">
        <a className="brand" href="/"><b aria-hidden="true" />KagamiPQ</a>
        <span className="pill">testnet demo</span>
        <a href="https://github.com/AjKadri/kagami-pq" target="_blank" rel="noreferrer">GitHub</a>
      </header>

      <section className="hero">
        <Radar blips={blips} />
        <div className="pitch">
          <h1>Free play</h1>
          <p className="synthetic">{COPY.disclaimer}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="links">
            <a className="btn tertiary" href="/demo">{COPY.backToStory}</a>
            <button className="tertiary" onClick={startOver} disabled={!!busy} aria-busy={working("reset")}>
              {working("reset") ? <>{spinner}Resetting…</> : "Reset demo"}
            </button>
          </div>
          <Outcome result={results.reset} />
        </div>
      </section>

      <section id="extras">
        <h2>Attack it</h2>
        <div className="extras">
          {ATTACKS.map((a) => (
            <article key={a.id} data-action={a.id}>
              <button className="primary" onClick={() => relay(a.id)} disabled={!!busy} aria-busy={working(a.id)}>
                {working(a.id) && results[a.id]?.tone === "pending" ? <>{spinner}Sending…</> : <>{a.title}<span className="arrow" aria-hidden="true">→</span></>}
              </button>
              <p className="note">{a.note}</p>
              <Outcome result={results[a.id]} />
            </article>
          ))}
          <article data-action="recover">
            <button onClick={() => relay("recover")} disabled={!!busy} aria-busy={working("recover")}>
              {working("recover") && results.recover?.tone === "pending" ? <>{spinner}Sending…</> : "Recover Cole's account"}
            </button>
            <p className="note">Cole takes the account back and registers a new key of their own. Dana still has to approve it.</p>
            <Outcome result={results.recover} />
            {coleNeedsApproval && approving !== "cole" && (
              <button onClick={() => { setApprovingIn("extras"); setApproving("cole"); setTyped(""); setResealed(false); }} disabled={!!busy}>Approve Cole's key…</button>
            )}
            {approvePanel("extras")}
            {coleApproved && (
              <>
                <p className="verdict good">Approved. Cole is back in the team.</p>
                <button onClick={() => void sealAll(SECRETS).then(() => setResealed(true))} disabled={!!busy}>Seal new secrets</button>
                {resealed && secret && <Access secret={secret} />}
              </>
            )}
          </article>
          <article>
            <button onClick={compare} disabled={!!busy} aria-busy={working("compare")}>
              {working("compare") ? <>{spinner}Comparing…</> : "Compare without the log"}
            </button>
            <p className="note">Seal a throwaway value to Cole by address alone.</p>
            {comparison && <p className="comparison">{comparison}</p>}
          </article>
        </div>
      </section>

      <CheckAddress />

      <details className="fold" open>
        <summary>Details: team vault, alerts, on-chain anchor and log</summary>
      <div className="columns">
        <div>
          <section>
            <h2>Dana's team vault</h2>
            <div className="members">
              {vault.members.map((m) => {
                const v = verdicts.get(m.id);
                const onChain = (v as { keySha3?: string } | undefined)?.keySha3;
                const changed = onChain !== undefined && onChain !== m.approved;
                const { state, label } = look(v);
                return (
                  <article key={m.id} className={`member ${state}`} data-member={m.id}>
                    <p className="who"><strong>{nameOf(m.id)}</strong> <small>{DEMO_PERSONAS[m.id].role}</small></p>
                    <span className={`badge ${state}`} title={v && !v.ok ? named(v.reason) : undefined}>{state === "bad" ? `blocked: ${label}` : label}</span>
                    <dl>
                      <dt>approved</dt><dd><code>{fp(m.approved)}</code></dd>
                      <dt>on chain</dt><dd><code className={changed ? "bad" : ""}>{onChain ? fp(onChain) : "…"}</code></dd>
                    </dl>
                    <div className="buttons">
                      {/* Only when approval is what is missing: it cannot fix an unsigned or copied key. */}
                      {changed && v && !v.ok && v.code === "key-not-approved" && <button onClick={() => { setApprovingIn("details"); setApproving(m.id); setTyped(""); }} disabled={!!busy}>Approve…</button>}
                      {m.id !== "dana" && <button className="quiet" onClick={() => act("remove", async () => update(await removeMember(vaultRef.current, m.id)))} disabled={!!busy}>Remove</button>}
                    </div>
                  </article>
                );
              })}
              <article className={`member outsider ${look(mallory).state}`} data-member="mallory">
                <p className="who"><strong>Mallory</strong> <small>Outside the team. Could Dana seal to them?</small></p>
                <span className={`badge ${look(mallory).state}`}>{mallory?.ok ? "yes" : mallory ? `no: ${look(mallory).label}` : "checking"}</span>
                {mallory && !mallory.ok && <p className="why">{named(mallory.reason)}.</p>}
              </article>
            </div>

            {approvePanel("details")}
            <p className="device">Cole's own device says their key fingerprint is <code>{fp(colesOwn)}</code></p>
          </section>

          <section>
            <h2>Secrets</h2>
            {vault.secrets.length === 0 && <button onClick={() => sealAll(SECRETS)} disabled={!!busy}>Seal both secrets to the team</button>}
            {vault.secrets.map((s) => (
              <article key={s.name} data-secret={s.name}>
                <div className="row">
                  <strong>{s.name}</strong> <span>v{s.version}, sealed {s.sealedAt} in this browser</span>
                  <button onClick={() => sealAll([s.name])} disabled={!!busy}>Rotate</button>
                </div>
                <p>Sealed to: <strong>{s.sealedTo.map(nameOf).join(", ") || "nobody"}</strong></p>
                {s.skipped.map((k) => <p key={k.id} className="skipped">Skipped {nameOf(k.id)}: {named(k.reason)}.</p>)}
                <p className="cipher"><code>{s.envelope?.slice(0, 80)}…</code></p>
              </article>
            ))}

            <h3>Open as…</h3>
            <p className="row">
              <select value={reader} onChange={(e) => setReader(e.target.value as PersonaId | "attacker")} aria-label="Open as">
                {(["dana", "ade", "bea", "cole"] as const).map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                <option value="attacker">Mallory</option>
              </select>
              <span>Decryption happens here, in your browser.</span>
            </p>
            {vault.secrets.map((s) => {
              const result = openAs(s, reader);
              return (
                <p key={s.name} data-open={s.name}>
                  <strong>{s.name} v{s.version}:</strong>{" "}
                  {result.ok ? <code className="good">{result.text}</code> : <span className="bad">cannot open ({result.text})</span>}
                </p>
              );
            })}
          </section>
        </div>

        <div>
          <section>
            <h2>Alerts</h2>
            {alerts.every((a) => a.resolved) && <p>No open alerts about this team.</p>}
            <ul className="alerts">
              {alerts.filter((a) => !a.resolved).map((a) => (
                <li key={a.id}>
                  <span className="badge bad">{RULE[a.rule] ?? a.rule}</span> <strong>{nameOf(who(a.address)!)}</strong> {named(a.message.replace(/^\S+ /, ""))}
                  <small>block {a.height} · <a href={EXPLORER_TX(a.txHash)} target="_blank" rel="noreferrer">{a.txHash.slice(0, 12)}…</a>{a.at ? ` · ${new Date(a.at).toLocaleTimeString()}` : ""}</small>
                </li>
              ))}
            </ul>
          </section>

          <Anchor />

          <section>
            <h2>The log</h2>
            <p>{head ? <>Verified in this browser: {head.treeSize} entries, signed root <code>{head.rootHash.slice(0, 16)}…</code>, through block {head.indexedHeight}.</> : "Verifying…"}</p>
            <h3>Vault history</h3>
            <ul className="history">{vault.history.map((h, i) => <li key={i}><small>{h.at}</small> {h.text}</li>)}</ul>
          </section>
        </div>
      </div>
      </details>
    </main>
  );
}
