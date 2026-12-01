import { useCallback, useEffect, useRef, useState } from "react";
import type { Verdict } from "kagami-pq";
import { DEMO_PERSONAS, demoFingerprint, type PersonaId } from "kagami-pq/demo";
import {
  approveKey, checkAddresses, loadVault, logHead, MEMBERS, nameOf, newVault, openAs, removeMember, rotate,
  saveVault, sealWithoutLog, type Vault,
} from "./vault.js";

const EXPLORER_TX = (hash: string) => `https://explore.qore.network/tx/${hash}`;
const SECRETS = ["DATABASE_URL", "STRIPE_KEY"];
const WATCHED = [...MEMBERS, "mallory" as const];
const fp = (hex: string) => hex.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");
const who = (address: string) => WATCHED.find((id) => DEMO_PERSONAS[id].address === address);

const BADGE: Record<string, string> = {
  hold: "key changed", "key-not-approved": "key changed: needs approval", "copied-key": "copied key",
  unbound: "no signed card", "not-in-log": "log catching up", "log-stale": "log lagging",
  "log-unverified": "log not verified", "chain-unavailable": "chain unreachable", "no-key": "no key",
};

interface Alert { id: string; rule: string; address: string; message: string; txHash: string; height: number; at: number | null; resolved?: boolean }

const ACTIONS = [
  { id: "swap", title: "1. Swap Cole's key", note: "A thief with Cole's account registers their own key and signs a card for it." },
  { id: "copy", title: "2. Copy Bea's key", note: "Mallory registers Bea's public key as their own." },
  { id: "unbound", title: "3. Unsigned key", note: "Cole's account registers a key with no signed card." },
] as const;

export function App() {
  const [vault, setVault] = useState<Vault>(loadVault);
  const [verdicts, setVerdicts] = useState<Map<PersonaId, Verdict>>(new Map());
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tx?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<PersonaId | null>(null);
  const [typed, setTyped] = useState("");
  const [reader, setReader] = useState<PersonaId | "attacker">("bea");
  const [recovered, setRecovered] = useState(() => localStorage.getItem("kagami-cole-recovered") === "1");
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

  const relay = (action: string) =>
    act(action, async () => {
      setComparison(null);
      setNotice({ text: "Transaction sent, waiting for the block…" });
      const id = crypto.randomUUID();
      // Link the transaction as soon as the node has it, without waiting for the block.
      const watch = setInterval(() => {
        void fetch(`/relay/v1/progress?id=${id}`)
          .then((r) => r.json())
          .then(({ sent }) => {
            const last = sent?.at(-1);
            if (last && watching) setNotice({ text: "Transaction sent, waiting for the block:", tx: last.hash });
          })
          .catch(() => {});
      }, 500);
      let watching = true;
      let res: Response;
      let body: any;
      try {
        res = await fetch(`/relay/v1/demo/${action}?id=${id}`, { method: "POST" });
        body = await res.json().catch(() => ({ error: `the relay answered HTTP ${res.status}` }));
      } finally {
        watching = false;
        clearInterval(watch);
      }
      if (!body.ok) {
        setNotice(null);
        throw new Error(body.error);
      }
      const sent = body.steps.filter((s: any) => s.tx);
      setNotice({ text: body.steps.map((s: any) => s.what).join(". "), tx: sent.at(-1)?.tx.hash });
      const wasRecovered = action === "recover" ? true : action === "reset" ? false : recovered;
      setRecovered(wasRecovered);
      localStorage.setItem("kagami-cole-recovered", wasRecovered ? "1" : "0");
      if (action === "reset") update(newVault());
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

  return (
    <main>
      <header>
        <h1>KagamiPQ</h1>
        <p>A transparency log for QoreChain encryption keys. A swapped key is caught before anything is sealed to it.</p>
        <p className="synthetic">Synthetic demo: fictional people, fake secrets, QoreChain testnet. KagamiPQ detects and blocks; it does not prevent an account takeover.</p>
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {notice && (
        <p className="notice" role="status">
          {notice.text} {notice.tx && <a href={EXPLORER_TX(notice.tx)} target="_blank" rel="noreferrer">tx {notice.tx.slice(0, 12)}…</a>}
        </p>
      )}

      <div className="columns">
        <div>
          <section>
            <h2>Dana's team vault</h2>
            <table>
              <thead><tr><th>Member</th><th>Approved key</th><th>Key on chain</th><th>Status</th><th /></tr></thead>
              <tbody>
                {vault.members.map((m) => {
                  const v = verdicts.get(m.id);
                  const onChain = (v as { keySha3?: string } | undefined)?.keySha3;
                  const changed = onChain !== undefined && onChain !== m.approved;
                  return (
                    <tr key={m.id} data-member={m.id}>
                      <td><strong>{nameOf(m.id)}</strong><small>{DEMO_PERSONAS[m.id].role}</small></td>
                      <td><code>{fp(m.approved)}</code></td>
                      <td><code className={changed ? "bad" : ""}>{onChain ? fp(onChain) : "…"}</code></td>
                      <td>
                        {!v ? <span className="badge">checking</span> : v.ok ? <span className="badge ok">ok</span>
                          : <span className="badge bad" title={v.reason}>blocked: {BADGE[v.code] ?? v.code}</span>}
                      </td>
                      <td className="buttons">
                        {/* Only when approval is what is missing: it cannot fix an unsigned or copied key. */}
                        {changed && v && !v.ok && v.code === "key-not-approved" && <button onClick={() => { setApproving(m.id); setTyped(""); }} disabled={!!busy}>Approve…</button>}
                        {m.id !== "dana" && <button className="quiet" onClick={() => act("remove", async () => update(await removeMember(vaultRef.current, m.id)))} disabled={!!busy}>Remove</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(() => {
              const v = verdicts.get("mallory");
              return (
                <p className="row outsider" data-member="mallory">
                  Outside the team, could Dana seal to <strong>Mallory</strong>?
                  {!v ? <span className="badge">checking</span> : v.ok ? <span className="badge ok">yes</span>
                    : <span className="badge bad">no: {BADGE[v.code] ?? v.code}</span>}
                  {v && !v.ok && <small>{v.reason}.</small>}
                </p>
              );
            })()}

            {approving && (
              <div className="approve">
                <h3>Approve {nameOf(approving)}'s new key?</h3>
                <p>Call {nameOf(approving)} on a channel the account thief does not control and ask them to read the first 8 characters of their key fingerprint.</p>
                <p>Key on chain: <code>{approvalKey ? fp(approvalKey) : "…"}</code></p>
                <label>What {nameOf(approving)} read to you <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="first 8 characters" /></label>
                {typed.replace(/\s/g, "").length >= 8 && !typedMatches && <p className="error">That does not match the key on chain. Do not approve: someone else may hold it.</p>}
                <div className="buttons">
                  <button disabled={!typedMatches || !!busy} onClick={() => { update(approveKey(vaultRef.current, approving, approvalKey!)); setApproving(null); void refresh(); }}>Approve this key</button>
                  <button className="quiet" onClick={() => setApproving(null)}>Cancel</button>
                </div>
              </div>
            )}

            <h3>Secrets</h3>
            {vault.secrets.length === 0 && <button onClick={() => sealAll(SECRETS)} disabled={!!busy}>Seal both secrets to the team</button>}
            {vault.secrets.map((s) => (
              <article key={s.name} data-secret={s.name}>
                <div className="row">
                  <strong>{s.name}</strong> <span>v{s.version}, sealed {s.sealedAt} in this browser</span>
                  <button onClick={() => sealAll([s.name])} disabled={!!busy}>Rotate</button>
                </div>
                <p>Sealed to: <strong>{s.sealedTo.map(nameOf).join(", ") || "nobody"}</strong></p>
                {s.skipped.map((k) => <p key={k.id} className="skipped">Skipped {nameOf(k.id)}: {k.reason}.</p>)}
                <p className="cipher"><code>{s.envelope?.slice(0, 80)}…</code></p>
              </article>
            ))}
          </section>

          <section>
            <h2>Open as…</h2>
            <p className="row">
              <select value={reader} onChange={(e) => setReader(e.target.value as PersonaId | "attacker")} aria-label="Open as">
                {(["dana", "ade", "bea", "cole"] as const).map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                <option value="attacker">The account thief</option>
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
          <section className="attack">
            <h2>Attack it</h2>
            <p>Each button sends a real testnet transaction.</p>
            {ACTIONS.map((a) => (
              <p key={a.id} className="action">
                <button className="danger" onClick={() => relay(a.id)} disabled={!!busy}>{busy === a.id ? "Sending…" : a.title}</button>
                <span>{a.note}</span>
              </p>
            ))}
            <p className="action">
              <button onClick={() => relay("recover")} disabled={!!busy}>{busy === "recover" ? "Sending…" : "Cole recovers"}</button>
              <span>Cole takes the account back and registers a new key of their own.</span>
            </p>
            <p className="action">
              <button className="quiet" onClick={() => relay("reset")} disabled={!!busy}>{busy === "reset" ? "Resetting…" : "Reset demo"}</button>
              <span>Restore every clean key and empty this browser's vault.</span>
            </p>
            <p className="device">Cole's own device says their key fingerprint is <code>{fp(colesOwn)}</code></p>
            <p className="action">
              <button className="quiet" disabled={!!busy} onClick={() => act("compare", async () => {
                const r = await sealWithoutLog(vaultRef.current, "cole");
                setComparison(r.attackerReads
                  ? `Plain QoreSeal sealed ${r.value} to Cole's address and THE THIEF CAN READ IT.`
                  : `Plain QoreSeal sealed to Cole's address; ${r.ownerReads ? "only Cole can read it" : "neither Cole's usual keys nor the thief can read it"}.`);
              })}>Compare: without the log</button>
              <span>Seal a throwaway value to Cole with the standard call.</span>
            </p>
            {comparison && <p className="comparison">{comparison}</p>}
          </section>

          <section>
            <h2>Alerts</h2>
            {alerts.every((a) => a.resolved) && <p>No open alerts about this team.</p>}
            <ul className="alerts">
              {alerts.filter((a) => !a.resolved).map((a) => (
                <li key={a.id}>
                  <span className="badge bad">{a.rule}</span> <strong>{nameOf(who(a.address)!)}</strong> {a.message.replace(/^\S+ /, "")}
                  <small>block {a.height} · <a href={EXPLORER_TX(a.txHash)} target="_blank" rel="noreferrer">{a.txHash.slice(0, 12)}…</a>{a.at ? ` · ${new Date(a.at).toLocaleTimeString()}` : ""}</small>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2>The log</h2>
            <p>{head ? <>Verified in this browser: {head.treeSize} entries, signed root <code>{head.rootHash.slice(0, 16)}…</code>, through block {head.indexedHeight}.</> : "Verifying…"}</p>
            <h3>Vault history</h3>
            <ul className="history">{vault.history.map((h, i) => <li key={i}><small>{h.at}</small> {h.text}</li>)}</ul>
          </section>
        </div>
      </div>
    </main>
  );
}
