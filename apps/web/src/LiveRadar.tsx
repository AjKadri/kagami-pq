/**
 * The landing page's radar. Every dot is the latest real key registration of one
 * address, read from the log; red means the monitor flagged it as changed or copied.
 * If the log cannot be read, the radar stays empty.
 */
import { useEffect, useRef, useState } from "react";

interface Registration { index: number; address: string; height: number; txHash: string }
type Flags = Record<string, "R1" | "R2">;

const SHOWN = 14;
const short = (a: string) => `${a.slice(0, 9)}…${a.slice(-4)}`;
const getJson = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));

/** A stable place for each transaction, spread out by its hash. */
function place(txHash: string) {
  const a = parseInt(txHash.slice(0, 4), 16) / 0xffff;
  const r = parseInt(txHash.slice(4, 8), 16) / 0xffff;
  const angle = a * 2 * Math.PI;
  const radius = 0.22 + Math.sqrt(r) * 0.68;
  return { left: `${50 + Math.sin(angle) * radius * 50}%`, top: `${50 - Math.cos(angle) * radius * 50}%` };
}

export function LiveRadar() {
  const [dots, setDots] = useState<Registration[]>([]);
  const [flags, setFlags] = useState<Flags>({});
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const [{ registrations }, { alerts }] = await Promise.all([
          getJson(`/log/v1/recent?limit=${SHOWN}`) as Promise<{ registrations: Registration[] }>,
          getJson("/monitor/v1/alerts?limit=60") as Promise<{ alerts: { rule: string; txHash: string }[] }>,
        ]);
        if (stopped) return;
        const flagged: Flags = {};
        // A copy outranks a change when one transaction raised both.
        for (const a of alerts) if (a.rule === "R2" || (a.rule === "R1" && !flagged[a.txHash])) flagged[a.txHash] = a.rule;
        const arrived = seen.current ? registrations.filter((r) => !seen.current!.has(r.txHash)) : [];
        seen.current = new Set(registrations.map((r) => r.txHash));
        setFlags(flagged);
        setDots(registrations);
        setFailed(false);
        // Something new just happened on chain: show it first.
        if (arrived.length) {
          setFresh((f) => new Set([...f, ...arrived.map((r) => r.txHash)]));
          setAt(0);
        }
      } catch {
        if (!stopped) setFailed(true);
      }
    };
    void load();
    const poll = setInterval(() => document.visibilityState === "visible" && void load(), 5000);
    return () => {
      stopped = true;
      clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const step = setInterval(() => setAt((i) => i + 1), 1800);
    return () => clearInterval(step);
  }, []);

  const current = dots.length ? dots[at % dots.length]! : null;
  const word = (tx: string) => (flags[tx] === "R2" ? "copied key" : flags[tx] === "R1" ? "key changed" : "key registered");

  return (
    <figure className="live">
      <div className="radar" role="img" aria-label="The newest key registrations in the log, shown as dots on a radar">
        <div className="rings" />
        <div className="sweep" />
        {dots.map((d) => (
          <div key={d.txHash} className={`blip ${flags[d.txHash] ? "bad" : "ok"}${current?.txHash === d.txHash ? " now" : " still"}`} style={place(d.txHash)}>
            <i />
          </div>
        ))}
      </div>
      <figcaption>
        {current ? (
          <>
            <span className="source">Live from the log · latest keys{fresh.has(current.txHash) ? " · new" : ""}</span>
            <span className={flags[current.txHash] ? "bad" : "good"} key={current.txHash}>
              {word(current.txHash)} · {short(current.address)} · block {current.height.toLocaleString("en-US")}
            </span>
          </>
        ) : (
          <span className="source">{failed ? "The log cannot be read just now." : "Reading the log…"}</span>
        )}
      </figcaption>
    </figure>
  );
}
