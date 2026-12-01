/** The front page. Every number on it is read live or links to the run that produced it. */
import { useEffect, useState } from "react";
import { Radar, type Blip } from "./Radar.js";
import "./landing.css";

const REPO = "https://github.com/AjKadri/kagami-pq";
const FILE = (path: string) => `${REPO}/blob/main/${path}`;
const EXPLORER = (path: string) => `https://explore.qore.network/${path}?network=testnet`;

/** A picture of the idea, not live data: one key out of place. */
const PICTURE: Blip[] = [
  { id: "dana", name: "", state: "ok", detail: "ok" },
  { id: "ade", name: "", state: "ok", detail: "ok" },
  { id: "bea", name: "", state: "ok", detail: "ok" },
  { id: "cole", name: "swapped key", state: "bad", detail: "swapped" },
  { id: "mallory", name: "", state: "ok", detail: "ok" },
];

const SNIPPET = `import { LogView, restChain, safeSeal } from "kagami-pq";

const { envelope, refused } = await safeSeal({
  chainId: "qorechain-diana", purpose: "chat",
  log: new LogView(LOG_URL), chain: restChain(REST_URL, RPC_URL),
  recipients: [{ address }], plaintext,
});`;

interface Figures { registrations?: number; addresses?: number; anchorTime?: string; anchorSize?: number; contract?: string }

function useFigures(): Figures {
  const [figures, setFigures] = useState<Figures>({});
  useEffect(() => {
    // A figure that cannot be read stays blank: never a remembered or invented one.
    void fetch("/log/v1/health").then((r) => r.json()).then((h) =>
      setFigures((f) => ({ ...f, registrations: h.keyRegistrations, addresses: h.keyAddresses }))).catch(() => {});
    void fetch("/anchor.json").then((r) => r.json()).then((a) =>
      setFigures((f) => ({ ...f, contract: a.contract, anchorTime: a.latest?.time ?? undefined, anchorSize: a.latest?.treeSize }))).catch(() => {});
  }, []);
  return figures;
}

const n = (value: number | undefined) => (value === undefined ? "…" : value.toLocaleString("en-US"));

export function Landing() {
  const figures = useFigures();
  return (
    <main className="landing">
      <header className="top">
        <span className="brand"><b aria-hidden="true" />KagamiPQ</span>
        <span className="pill">QoreChain testnet</span>
        <a href="/demo">Demo</a>
      </header>

      <div className="lead">
        <Radar blips={PICTURE} />
        <div>
          <p className="eyebrow">KagamiPQ</p>
          <h1>Catch a swapped encryption key <em>before</em> anything is sealed to it.</h1>
          <p className="sub">A public, signed record of every ML-KEM key change on QoreChain, and a sealing call that checks it first.</p>
          <div className="cta">
            <a className="button primary" href="/demo">Try the live attack, no wallet</a>
            <a className="button" href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          </div>
        </div>
      </div>

      <div className="block">
        <h2>The problem</h2>
        <p className="big">Whoever takes over an account can swap its encryption key. Everything sealed to that address afterwards is theirs to read.</p>
        <p className="muted">QoreChain's key registry answers with the current key only. A sender asking for it has no way to see that it changed yesterday, or a minute ago.</p>
      </div>

      <div className="block">
        <h2>How it works</h2>
        <ol className="steps">
          <li><b>01</b><h3>Log every key change</h3><p>An indexer appends each registration to an append-only log with signed tree heads.</p></li>
          <li><b>02</b><h3>Flag swaps and copies within seconds</h3><p>A monitor raises an alert when a key is replaced, copied from someone else, or has no signed card.</p></li>
          <li><b>03</b><h3>Refuse before sealing</h3><p><code>safeSeal</code> holds back a changed key: until you approve it if you pinned the old one, and for five minutes if you did not.</p></li>
        </ol>
      </div>

      <div className="block">
        <h2>What you get</h2>
        <div className="features">
          <article>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <path className="wire" d="M60 12 32 32M60 12l28 20M32 32 18 52M32 32l14 20M88 32 74 52M88 32l14 20" />
              <circle cx="60" cy="12" r="6" className="hot" /><circle cx="32" cy="32" r="5" /><circle cx="88" cy="32" r="5" />
              <rect x="13" y="47" width="10" height="10" rx="2" /><rect x="41" y="47" width="10" height="10" rx="2" /><rect x="69" y="47" width="10" height="10" rx="2" /><rect x="97" y="47" width="10" height="10" rx="2" />
            </svg>
            <h3>Signed append-only log</h3>
            <p>A Merkle log with ML-DSA-87 signed tree heads, inclusion and consistency proofs. Clients verify it themselves.</p>
          </article>
          <article>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <path className="wire" d="M6 40h30l8-24 12 40 10-28 7 12h41" />
              <circle cx="56" cy="56" r="4" className="alert" /><circle cx="56" cy="56" r="9" className="halo" />
            </svg>
            <h3>Monitor alerts</h3>
            <p>Changed key, copied key, unsigned key. A live feed anyone can subscribe to for an address.</p>
          </article>
          <article>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <circle cx="22" cy="32" r="10" className="wire" /><path className="wire" d="M32 32h28M50 32v9M58 32v7" />
              <path className="wire" d="M78 14v36" /><path className="alert-line" d="m92 22 18 20m0-20L92 42" />
            </svg>
            <h3>safeSeal</h3>
            <p>QoreSeal with checks first. It verifies the log, the key on chain and the signed card, and never fails open.</p>
          </article>
          <article>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <g><rect x="10" y="14" width="18" height="9" rx="2" /><rect x="32" y="14" width="18" height="9" rx="2" /><rect x="54" y="14" width="18" height="9" rx="2" /></g>
              <g><rect x="10" y="40" width="18" height="9" rx="2" /><rect x="32" y="40" width="18" height="9" rx="2" /><rect x="54" y="40" width="18" height="9" rx="2" /></g>
              <path className="wire" d="m86 33 8 8 16-18" />
            </svg>
            <h3>Team vault approval</h3>
            <p>A changed key stays blocked until the admin types the fingerprint the member reads out over another channel.</p>
          </article>
          <article className="wide">
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <rect x="8" y="22" width="26" height="20" rx="6" className="wire" /><rect x="47" y="22" width="26" height="20" rx="6" className="wire" /><rect x="86" y="22" width="26" height="20" rx="6" className="wire" />
              <path className="wire" d="M34 32h13M73 32h13" />
            </svg>
            <h3>On-chain anchor and the R4 check</h3>
            <p>Tree heads are written to a contract on QoreChain's EVM. Anyone can hold the live log to them with one command, which ends in <code>R4 PASS</code> or <code>R4 FAIL</code>.</p>
          </article>
        </div>
      </div>

      <div className="block">
        <h2>Proof</h2>
        <dl className="proof">
          <div>
            <dt>20/20</dt>
            <dd>scripted swaps and copies flagged. <a href={FILE("docs/m4-latency.json")} target="_blank" rel="noreferrer">Every run, with tx hashes</a></dd>
          </div>
          <div>
            <dt>2.5 s</dt>
            <dd>slowest alert, from submitting the transaction, measured 1 Dec 2026 from the demo's server. <a href={`${REPO}#time-to-alert`} target="_blank" rel="noreferrer">Method</a></dd>
          </div>
          <div>
            <dt data-figure="registrations">{n(figures.registrations)}</dt>
            <dd>key registrations logged, from {n(figures.addresses)} testnet addresses (our demo's included). Live from <a href="/log/v1/health">the log</a></dd>
          </div>
          <div>
            <dt>Daily</dt>
            <dd>
              anchored on chain.
              {figures.anchorTime && <> Latest: {figures.anchorTime.slice(0, 10)}, {n(figures.anchorSize)} entries.</>}
              {figures.contract && <> <a href={EXPLORER(`address/${figures.contract}`)} target="_blank" rel="noreferrer">Contract</a></>}
            </dd>
          </div>
        </dl>
      </div>

      <div className="block">
        <h2>For developers</h2>
        <p className="muted">Check a recipient before you seal to them. The package is in the repository; it is not published to npm.</p>
        <pre><code>{SNIPPET}</code></pre>
        <p><a href={`${REPO}#safeseal`} target="_blank" rel="noreferrer">Refusal codes and overrides</a> · <a href={REPO} target="_blank" rel="noreferrer">Repository</a></p>
      </div>

      <div className="block faq">
        <h2>Questions and limits</h2>
        <details><summary>Does it stop an account takeover?</summary><p>No. It detects the key swap and blocks sealing to it. It cannot protect what was sealed before the swap.</p></details>
        <details><summary>What if I never sealed to this person before?</summary><p>You have the five-minute hold and the alert. A thief with the account can sign a valid card, so after the hold a sender with no pinned key will seal to the new key.</p></details>
        <details><summary>Can the log operator cheat?</summary><p>Rewriting anchored history is detectable by anyone. There is one operator, and entries not yet anchored rest on its signature alone.</p></details>
        <details><summary>Is all of it quantum-safe?</summary><p>Sealing uses ML-KEM-1024 with X25519 and tree heads use ML-DSA-87. The anchor transaction is signed with classical ECDSA inside a window opened with a post-quantum signature.</p></details>
        <details><summary>Is this on mainnet?</summary><p>No. Testnet only, with fictional people and fake secrets in the demo.</p></details>
        <p><a href={`${REPO}#limitations`} target="_blank" rel="noreferrer">The full list of limitations</a></p>
      </div>

      <footer>
        <a href="/demo">Demo</a>
        <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
        <span>Video (coming)</span>
        <a href={FILE("AI_USAGE.md")} target="_blank" rel="noreferrer">AI_USAGE.md</a>
        <small>Built for Build Before Q-Day</small>
      </footer>
    </main>
  );
}
