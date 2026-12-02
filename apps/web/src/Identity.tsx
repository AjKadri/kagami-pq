/** "Get a test identity": a throwaway account in this browser that goes through the whole story. */
import { useEffect, useRef, useState } from "react";
import { IDENTITY as T } from "./identity-copy.js";
import { forget, load, save, type Stored } from "./identity/store.js";
import type { Session } from "./identity/session.js";
import { named } from "./words.js";

const MAX = 200;
const SHOWN = 120;
const STEP_ORDER = ["funding", "pqc", "kem", "card"] as const;
type Step = (typeof STEP_ORDER)[number];
const short = (a: string) => `${a.slice(0, 12)}…${a.slice(-6)}`;
const loadSession = () => import("./identity/session.js");

export function Identity() {
  const [stored, setStored] = useState<Stored | null>(() => load());
  const [session, setSession] = useState<Session | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [failure, setFailure] = useState<{ step: Step; why: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"seal" | "takeover" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forgotten, setForgotten] = useState(false);
  const running = useRef(false);

  const update = (next: Stored) => { save(next); setStored(next); };

  /** Open the session for the stored phrase, and carry on with setup if it never finished. */
  async function start(from: Stored | null) {
    if (running.current) return;
    running.current = true;
    setFailure(null);
    setForgotten(false);
    // Show progress at once: the first visit downloads the chain code, which takes a while on a slow connection.
    if (!from?.ready) setStep("funding");
    try {
      const mod = await loadSession();
      let current = from;
      if (!current) {
        const mnemonic = mod.newMnemonic();
        const made = await mod.openSession(mnemonic);
        current = { mnemonic, address: made.address, ready: false };
        update(current);
      }
      const s = await mod.openSession(current.mnemonic);
      setSession(s);
      if (!current.ready) {
        try {
          const done = await s.runSetup((st) => setStep(st));
          update({ ...current, ready: true, fundingHash: done.fundingHash ?? current.fundingHash });
        } catch (err) {
          const e = err as { step?: Step; cause?: { message?: string }; message: string };
          setFailure({ step: e.step ?? "funding", why: e.cause?.message ?? e.message });
        }
      }
    } catch (err) {
      setFailure({ step: "funding", why: (err as Error).message });
    } finally {
      setStep(null);
      running.current = false;
    }
  }

  // Coming back to an identity: load the chain code now, because the section is open.
  useEffect(() => { if (stored) void start(stored); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function sealIt() {
    if (!session || !stored || !note.trim()) return;
    setBusy("seal");
    setError(null);
    try {
      const out = await session.seal(note.slice(0, MAX));
      if (!out.envelope) return setError(T.seal.refused(named(out.refused?.reason ?? "it could not be checked")));
      update({ ...stored, sealed: { text: note.slice(0, MAX), envelope: out.envelope }, opened: undefined });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function openIt() {
    if (!session || !stored?.sealed) return;
    try {
      update({ ...stored, opened: session.openEnvelope(stored.sealed.envelope) });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function takeOver() {
    if (!session || !stored) return;
    setBusy("takeover");
    setError(null);
    try {
      const done = await session.takeover();
      const after = await session.seal("a note after the takeover");
      const refusal = after.envelope ? "sealed" : after.refused?.code === "unbound" ? "unbound" : after.refused?.code === "hold" ? "hold" : `other:${named(after.refused?.reason ?? "")}`;
      update({ ...stored, takeover: { hash: done.hash, seconds: done.seconds, message: done.message, refusal } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function forgetIt() {
    forget();
    setStored(null);
    setSession(null);
    setNote("");
    setFailure(null);
    setForgotten(true);
  }

  const settingUp = step !== null;
  const ready = !!stored?.ready;
  // Coming back: what was done shows at once; the buttons wake up when the chain code has loaded.
  const loading = ready && !session;

  return (
    <section className="identity">
      <h2>{T.title}</h2>
      <p className="sentence">{T.intro}</p>
      <p className="warn" role="note">{T.warning}</p>

      {!stored && !settingUp && (
        <button className="primary calm" onClick={() => void start(null)}>{T.get}<span className="arrow" aria-hidden="true">→</span></button>
      )}
      {forgotten && !stored && <p className="note">{T.forgotten}</p>}

      {(settingUp || (stored && !stored.ready && !failure)) && (
        <ol className="progress" aria-live="polite">
          {STEP_ORDER.map((s) => (
            <li key={s} className={step === s ? "now" : step && STEP_ORDER.indexOf(s) < STEP_ORDER.indexOf(step) ? "past" : ""}>{T.steps[s]}</li>
          ))}
        </ol>
      )}

      {failure && (
        <div className="panel bad" role="alert">
          <p className="verdict">{T.failed[failure.step](named(failure.why))}</p>
          <p>{T.retryHint}</p>
          <button className="primary calm" onClick={() => void start(stored)} disabled={settingUp}>{T.tryAgain}</button>
        </div>
      )}

      {ready && stored && (
        <>
          <div className="panel good">
            <p className="verdict">{T.ready}</p>
            <p>{T.readyBody}</p>
            <p className="note">{T.address}</p>
            <p><a className="chip addr" href={`https://explore.qore.network/address/${stored.address}?network=testnet`} target="_blank" rel="noreferrer" title={T.explorer}>{short(stored.address)}</a></p>
            <details className="tech">
              <summary>{T.showPhrase}</summary>
              <p className="note">{T.phraseNote}</p>
              <p><code>{stored.mnemonic}</code></p>
            </details>
          </div>

          <h3>{T.seal.title}</h3>
          <label className="stack">{T.seal.label}
            <textarea value={note} maxLength={MAX} rows={2} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="primary calm" onClick={() => void sealIt()} disabled={busy !== null || loading || !note.trim()} aria-busy={busy === "seal"}>
            {busy === "seal" ? <><span className="spinner" aria-hidden="true" />{T.seal.busy}</> : <>{T.seal.button}<span className="arrow" aria-hidden="true">→</span></>}
          </button>
          {stored.sealed && (
            <div className="panel good">
              <p className="verdict">{T.seal.sealed}</p>
              <p className="note">{T.seal.ciphertext(Math.min(SHOWN, stored.sealed.envelope.length), stored.sealed.envelope.length)}</p>
              <pre className="cipher"><code>{stored.sealed.envelope.slice(0, SHOWN)}…</code></pre>
              {stored.opened === undefined
                ? <button className="primary calm" onClick={() => void openIt()} disabled={loading}>{T.seal.open}</button>
                : <><p className="note">{T.seal.opened}</p><p className="plain">{stored.opened}</p></>}
            </div>
          )}

          <h3>{T.takeover.title}</h3>
          <p className="sentence">{T.takeover.context}</p>
          {!stored.takeover && (
            <button className="primary" onClick={() => void takeOver()} disabled={busy !== null || loading} aria-busy={busy === "takeover"}>
              {busy === "takeover" ? <><span className="spinner" aria-hidden="true" />{T.takeover.busy}</> : <>{T.takeover.button}<span className="arrow" aria-hidden="true">→</span></>}
            </button>
          )}
          {stored.takeover && (
            <div className="panel bad">
              <p className="verdict">{stored.takeover.seconds ? T.takeover.flagged(stored.takeover.seconds) : T.takeover.silent}</p>
              {stored.takeover.message && <p>{T.takeover.alert(named(stored.takeover.message))}</p>}
              <p>{stored.takeover.refusal === "unbound" ? T.takeover.refusedUnbound : stored.takeover.refusal === "hold" ? T.takeover.held : stored.takeover.refusal === "sealed" ? T.takeover.stillSealed : T.takeover.refused(stored.takeover.refusal?.replace(/^other:/, "") ?? "")}</p>
              <p className="note">{T.takeover.done}</p>
              <p><a href={`https://explore.qore.network/tx/${stored.takeover.hash}?network=testnet`} target="_blank" rel="noreferrer">{T.takeover.tx} {stored.takeover.hash.slice(0, 10)}…</a></p>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}

      {stored && <p><button className="tertiary" onClick={forgetIt} disabled={settingUp || busy !== null}>{T.forget}</button></p>}
    </section>
  );
}
