/** Seal a short note to any address with the real safeSeal. Runs in the browser; no wallet, no server write. */
import { useEffect, useRef, useState } from "react";
import { DEMO_PERSONAS } from "kagami-pq/demo";
import { SEAL } from "./seal-copy.js";
import { Identity } from "./Identity.js";
import { onLogWaiting, sealNote } from "./vault.js";
import { named } from "./words.js";
import "./story.css";
import "./seal.css";

const MAX = 200;
const COOLDOWN_MS = 4000;
const SHOWN = 120;
const fp = (hex: string) => hex.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");
const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-4)}`;

interface Report { tone: "good" | "bad"; headline: string; lines: string[]; ciphertext?: string }

export function SealNote() {
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [waiting, setWaiting] = useState(false);
  const last = useRef(0);
  useEffect(() => onLogWaiting(setWaiting), []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const target = address.trim();
    if (!/^qor1[0-9a-z]{38,90}$/.test(target)) return setReport({ tone: "bad", headline: SEAL.invalid, lines: [] });
    if (!note.trim()) return setReport({ tone: "bad", headline: SEAL.empty, lines: [] });
    if (Date.now() - last.current < COOLDOWN_MS) return setReport({ tone: "bad", headline: SEAL.wait, lines: [] });
    last.current = Date.now();
    setBusy(true);
    setReport(null);
    try {
      const out = await sealNote(target, note.slice(0, MAX));
      if (out.envelope) {
        setReport({
          tone: "good",
          headline: SEAL.sealed,
          lines: [SEAL.sealedTo(short(target), out.keySha3 ? fp(out.keySha3) : ""), ...(out.head ? [SEAL.log(out.head.treeSize)] : [])],
          ciphertext: out.envelope,
        });
      } else {
        const r = out.refused;
        const headline = !r ? SEAL.refused("it could not be checked")
          : r.code === "no-key" ? SEAL.noKey
          : r.code === "hold" ? SEAL.hold
          : r.code === "unbound" ? SEAL.unbound
          : r.code === "copied-key" ? SEAL.copied(named(r.firstHolder ?? "another account"))
          : SEAL.refused(named(r.reason));
        setReport({ tone: "bad", headline, lines: [...(r?.keySha3 ? [SEAL.keyOnChain(fp(r.keySha3))] : [])] });
      }
    } catch (err) {
      setReport({ tone: "bad", headline: SEAL.failed((err as Error).message), lines: [] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <header className="top">
        <a className="brand" href="/"><b aria-hidden="true" />KagamiPQ</a>
        <span className="pill">testnet demo</span>
        <a href="/demo">{SEAL.back}</a>
      </header>

      <section className="guided seal">
        <div className="pitch">
          <h1>{SEAL.title}</h1>
          <p className="sentence">{SEAL.intro}</p>
          <Identity />
          <h2 className="seal-heading">{SEAL.anyHeading}</h2>
          <p className="warn" role="note">{SEAL.warning} {SEAL.noWallet}</p>
          <form onSubmit={submit} className="seal-form">
            <label>{SEAL.addressLabel}
              <input value={address} placeholder="qor1…" onChange={(e) => setAddress(e.target.value)} spellCheck={false} autoCapitalize="none" autoCorrect="off" />
            </label>
            <div className="try">{SEAL.tryLabel}
              {(["dana", "cole", "bea"] as const).map((id) => (
                <button type="button" key={id} className="chip" onClick={() => setAddress(DEMO_PERSONAS[id].address)}>{DEMO_PERSONAS[id].name}</button>
              ))}
            </div>
            <label>{SEAL.noteLabel}
              <textarea value={note} maxLength={MAX} rows={3} onChange={(e) => setNote(e.target.value)} />
            </label>
            <p className="note">{SEAL.counter(note.length, MAX)}</p>
            <button className="primary calm" type="submit" disabled={busy} aria-busy={busy}>
              {busy ? <><span className="spinner" aria-hidden="true" />{waiting ? SEAL.waitingLog : SEAL.busy}</> : <>{SEAL.button}<span className="arrow" aria-hidden="true">→</span></>}
            </button>
          </form>
          {report && (
            <div className={`panel ${report.tone}`} role="status">
              <p className="verdict">{report.headline}</p>
              {report.lines.map((line) => <p key={line}>{line}</p>)}
              {report.ciphertext && (
                <>
                  <p className="note">{SEAL.ciphertext(Math.min(SHOWN, report.ciphertext.length), report.ciphertext.length)}</p>
                  <pre className="cipher"><code>{report.ciphertext.slice(0, SHOWN)}…</code></pre>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
