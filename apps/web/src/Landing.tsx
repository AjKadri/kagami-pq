/** The front page. Every number on it is read live or links to the run that produced it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LiveRadar } from "./LiveRadar.js";
import "./landing.css";

const REPO = "https://github.com/AjKadri/kagami-pq";
const FILE = (path: string) => `${REPO}/blob/main/${path}`;
const EXPLORER = (path: string) => `https://explore.qore.network/${path}?network=testnet`;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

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

/** Fade sections in as they arrive. Without motion (or without JavaScript) nothing is ever hidden. */
function useReveal() {
  useEffect(() => {
    if (still() || !("IntersectionObserver" in window)) return;
    document.documentElement.classList.add("motion");
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("in");
        seen.unobserve(e.target);
      }
    }, { rootMargin: "0px 0px -8% 0px" });
    document.querySelectorAll("[data-reveal]").forEach((el) => seen.observe(el));
    return () => {
      seen.disconnect();
      document.documentElement.classList.remove("motion");
    };
  }, []);
}

const format = (value: number, decimals: number) => value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** A number that counts up the first time it is scrolled into view. */
function Count({ to, decimals = 0, suffix = "" }: { to: number | undefined; decimals?: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<number>();
  useEffect(() => {
    if (to === undefined) return;
    if (still() || !("IntersectionObserver" in window)) return setShown(to);
    let frame = 0;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry!.isIntersecting) return;
      seen.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min((now - start) / 1200, 1);
        setShown(to * (1 - Math.pow(1 - t, 3)));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, { threshold: 0.6 });
    seen.observe(ref.current!);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [to]);
  const final = to === undefined ? "…" : format(to, decimals) + suffix;
  return (
    <span ref={ref} aria-label={final}>
      <span aria-hidden="true">{to === undefined ? "…" : format(shown ?? 0, decimals) + suffix}</span>
    </span>
  );
}

/* Schematic pictures for the three steps: shapes only, no made-up data. */
const PICTURES: ReactNode[] = [
  <div className="pic pic-log" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ animationDelay: `${i * 0.18}s` }}><b /><span /><i /></div>)}</div>,
  <svg className="pic" viewBox="0 0 320 220" aria-hidden="true">
    <path className="wire" d="M10 130h80l22-66 32 112 28-78 18 32h120" />
    <circle className="alert" cx="144" cy="176" r="9" /><circle className="halo" cx="144" cy="176" r="22" /><circle className="halo faint" cx="144" cy="176" r="38" />
  </svg>,
  <svg className="pic" viewBox="0 0 320 220" aria-hidden="true">
    <circle className="wire" cx="62" cy="110" r="30" /><path className="wire" d="M92 110h78M140 110v24M160 110v18" />
    <path className="wire" d="M205 40v140" />
    <path className="alert-line" d="m236 84 52 52m0-52-52 52" />
  </svg>,
];

const STEPS = [
  { title: "Log every key change", body: "An indexer appends each registration to an append-only log. The log signs its tree heads with ML-DSA-87, and anyone can check them." },
  { title: "Flag swaps and copies within seconds", body: "A monitor raises an alert when a key is replaced, copied from someone else, or has no signed card. In 20 of 20 scripted attacks the alert came within 2.5 seconds." },
  { title: "Refuse before sealing", body: <><code>safeSeal</code> holds back a changed key: until you approve it if you pinned the old one, and for five minutes if you did not.</> },
];

function HowItWorks() {
  const [active, setActive] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    // The step crossing the middle of the screen is the one the picture shows.
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
    }, { rootMargin: "-48% 0px -48% 0px" });
    list.current!.querySelectorAll("li").forEach((li) => seen.observe(li));
    return () => seen.disconnect();
  }, []);
  return (
    <div className="how">
      <div className="stage" aria-hidden="true">
        {PICTURES.map((picture, i) => <div key={i} className={i === active ? "frame on" : "frame"}>{picture}</div>)}
      </div>
      <ol ref={list}>
        {STEPS.map((step, i) => (
          <li key={i} data-step={i} className={i === active ? "on" : ""}>
            <b>0{i + 1}</b>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
            <div className="inline">{PICTURES[i]}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Landing() {
  const figures = useFigures();
  useReveal();
  return (
    <main className="landing">
      <header className="top">
        <span className="brand"><b aria-hidden="true" />KagamiPQ</span>
        <span className="pill">QoreChain testnet</span>
        <nav aria-label="Pages"><a href="/demo">Open the demo</a><a href="/seal">Seal a note</a></nav>
      </header>

      <div className="lead">
        <div className="words">
          <p className="eyebrow">KagamiPQ</p>
          <h1>Catch a swapped encryption key <em>before</em> anything is sealed to it.</h1>
          <p className="sub">A public, signed record of every ML-KEM key change on QoreChain, and a sealing call that checks it first.</p>
          <div className="cta">
            <a className="btn primary" href="/demo">Try the live attack, no wallet<span className="arrow" aria-hidden="true">→</span></a>
            <a className="btn" href={REPO} target="_blank" rel="noreferrer">View on GitHub</a>
          </div>
          <a className="btn tertiary seal-link" href="/seal">Or seal a note to any address →</a>
        </div>
        <LiveRadar />
      </div>

      <div className="block" data-reveal>
        <h2><small>The problem</small>One swapped key, and the next secret is theirs.</h2>
        <p className="big">Whoever takes over an account can swap its encryption key. Everything sealed to that address afterwards is theirs to read.</p>
        <p className="muted">QoreChain's key registry answers with the current key only. A sender asking for it has no way to see that it changed yesterday, or a minute ago.</p>
      </div>

      <div className="block">
        <h2 data-reveal><small>How it works</small>Record, flag, refuse.</h2>
        <HowItWorks />
      </div>

      <div className="block">
        <h2 data-reveal><small>What you get</small>Five parts, each checkable.</h2>
        <div className="bento">
          <article className="a-log" data-reveal>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <path className="wire" d="M60 12 32 32M60 12l28 20M32 32 18 52M32 32l14 20M88 32 74 52M88 32l14 20" />
              <circle cx="60" cy="12" r="6" className="hot" /><circle cx="32" cy="32" r="5" /><circle cx="88" cy="32" r="5" />
              <rect x="13" y="47" width="10" height="10" rx="2" /><rect x="41" y="47" width="10" height="10" rx="2" /><rect x="69" y="47" width="10" height="10" rx="2" /><rect x="97" y="47" width="10" height="10" rx="2" />
            </svg>
            <h3>Signed append-only log</h3>
            <p>A Merkle log with ML-DSA-87 signed tree heads, inclusion and consistency proofs. Clients verify it themselves.</p>
          </article>
          <article className="a-monitor" data-reveal>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <path className="wire" d="M6 40h30l8-24 12 40 10-28 7 12h41" />
              <circle cx="56" cy="56" r="4" className="alert" /><circle cx="56" cy="56" r="9" className="halo" />
            </svg>
            <h3>Monitor alerts</h3>
            <p>Changed key, copied key, unsigned key. A live feed anyone can subscribe to for an address.</p>
          </article>
          <article className="a-seal" data-reveal>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <circle cx="22" cy="32" r="10" className="wire" /><path className="wire" d="M32 32h28M50 32v9M58 32v7" />
              <path className="wire" d="M78 14v36" /><path className="alert-line" d="m92 22 18 20m0-20L92 42" />
            </svg>
            <h3>safeSeal</h3>
            <p>QoreSeal with checks first: the log, the key on chain and the signed card. It never fails open.</p>
          </article>
          <article className="a-vault" data-reveal>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <g><rect x="10" y="14" width="18" height="9" rx="2" /><rect x="32" y="14" width="18" height="9" rx="2" /><rect x="54" y="14" width="18" height="9" rx="2" /></g>
              <g><rect x="10" y="40" width="18" height="9" rx="2" /><rect x="32" y="40" width="18" height="9" rx="2" /><rect x="54" y="40" width="18" height="9" rx="2" /></g>
              <path className="wire" d="m86 33 8 8 16-18" />
            </svg>
            <h3>Team vault approval</h3>
            <p>A changed key stays blocked until the admin types the fingerprint the member reads out over another channel.</p>
          </article>
          <article className="a-anchor" data-reveal>
            <svg viewBox="0 0 120 64" aria-hidden="true">
              <rect x="8" y="22" width="26" height="20" rx="6" className="wire" /><rect x="47" y="22" width="26" height="20" rx="6" className="wire" /><rect x="86" y="22" width="26" height="20" rx="6" className="wire" />
              <path className="wire" d="M34 32h13M73 32h13" />
            </svg>
            <h3>On-chain anchor and R4 check</h3>
            <p>Tree heads are written to a contract on QoreChain's EVM. One command holds the live log to them.</p>
          </article>
        </div>
      </div>

      <div className="block">
        <h2 data-reveal><small>Proof</small>Numbers you can open.</h2>
        <dl className="proof" data-reveal>
          <div>
            <dt><Count to={20} suffix="/20" /></dt>
            <dd>scripted swaps and copies flagged. <a href={FILE("docs/m4-latency.json")} target="_blank" rel="noreferrer">Every run, with tx hashes</a></dd>
          </div>
          <div>
            <dt><Count to={2.5} decimals={1} suffix=" s" /></dt>
            <dd>slowest alert, from submitting the transaction, measured 1 Dec 2026 from the demo's server. <a href={`${REPO}#time-to-alert`} target="_blank" rel="noreferrer">Method</a></dd>
          </div>
          <div>
            <dt data-figure="registrations"><Count to={figures.registrations} /></dt>
            <dd>key registrations logged, from {figures.addresses === undefined ? "…" : format(figures.addresses, 0)} testnet addresses (our demo's included). Live from <a href="/log/v1/health">the log</a></dd>
          </div>
          <div>
            <dt>Daily</dt>
            <dd>
              anchored on chain.{figures.anchorTime && figures.anchorSize !== undefined && <> Latest: {figures.anchorTime.slice(0, 10)}, {format(figures.anchorSize, 0)} entries.</>}
              {figures.contract && <> <a href={EXPLORER(`address/${figures.contract}`)} target="_blank" rel="noreferrer">Contract</a></>}
            </dd>
          </div>
        </dl>
      </div>

      <div className="block" data-reveal>
        <h2><small>For developers</small>One call before you seal.</h2>
        <p className="muted"><code>safeSeal</code> takes what QoreSeal takes, plus the log, and returns what it sealed and whom it refused. The package is in the repository; it is not published to npm.</p>
        <p className="links"><a href={`${REPO}#safeseal`} target="_blank" rel="noreferrer">Code and refusal codes</a><a href="/demo">See it refuse, live</a><a href={REPO} target="_blank" rel="noreferrer">Repository</a></p>
      </div>

      <div className="block faq" data-reveal>
        <h2><small>Questions and limits</small>What it does not do.</h2>
        <details><summary>Does it stop an account takeover?</summary><p>No. It detects the key swap and blocks sealing to it. It cannot protect what was sealed before the swap.</p></details>
        <details><summary>What if I never sealed to this person before?</summary><p>You have the five-minute hold and the alert. A thief with the account can sign a valid card, so after the hold a sender with no pinned key will seal to the new key.</p></details>
        <details><summary>Can the log operator cheat?</summary><p>Rewriting anchored history is detectable by anyone. There is one operator, and entries not yet anchored rest on its signature alone.</p></details>
        <details><summary>Is all of it quantum-safe?</summary><p>Sealing uses ML-KEM-1024 with X25519 and tree heads use ML-DSA-87. The anchor transaction is signed with classical ECDSA inside a window opened with a post-quantum signature.</p></details>
        <details><summary>Is this on mainnet?</summary><p>No. Testnet only, with fictional people and fake secrets in the demo.</p></details>
        <p><a href={`${REPO}#limitations`} target="_blank" rel="noreferrer">The full list of limitations</a></p>
      </div>

      <div className="band" data-reveal>
        <h2>Swap a key. Watch it get caught.</h2>
        <p>Real testnet transactions, no wallet, about a minute.</p>
        <div className="cta">
          <a className="btn primary" href="/demo">Try the live attack<span className="arrow" aria-hidden="true">→</span></a>
          <a className="btn" href="/seal">Seal a note</a>
        </div>
      </div>

      <footer>
        <a href="/demo">Open the demo</a>
        <a href="/seal">Seal a note</a>
        <a href={REPO} target="_blank" rel="noreferrer">View on GitHub</a>
        <a href="https://youtu.be/DFXtEmHl7lI" target="_blank" rel="noreferrer">Demo video</a>
        <small>Built for Build Before Q-Day</small>
      </footer>
    </main>
  );
}
