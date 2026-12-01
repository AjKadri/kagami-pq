/** Paste an address and see its registered key and what safeSeal would make of it. No wallet. */
import { useState } from "react";
import { COPY } from "./copy.js";
import { checkAsStranger, logHead } from "./vault.js";
import { named } from "./words.js";

const text = COPY.address;
const fp = (hex: string) => hex.slice(0, 16).replace(/(.{4})(?=.)/g, "$1 ");

interface Report { tone: "good" | "bad"; headline: string; lines: string[]; address?: string }

async function inspect(address: string): Promise<Report> {
  const verdict = await checkAsStranger(address);
  const res = await fetch(`/log/v1/address/${address}`);
  if (!res.ok) throw new Error(`the log answered HTTP ${res.status}`);
  const { entries } = (await res.json()) as { entries: { entry: { kind: string; height: number; kemKeySha3: string | null } }[] };
  const registrations = entries.filter((e) => e.entry.kind === "kem-register");
  if (!verdict.ok && verdict.code === "no-key") return { tone: "bad", headline: text.none, lines: [text.history(registrations.length)], address };
  const key = verdict.keySha3;
  const since = [...registrations].reverse().find((e) => e.entry.kemKeySha3 === key)?.entry.height;
  return {
    tone: verdict.ok ? "good" : "bad",
    headline: verdict.ok ? text.ok : verdict.code === "hold" ? text.hold : text.refused(named(verdict.reason)),
    lines: [
      ...(key && since !== undefined ? [text.key(fp(key), since)] : []),
      text.history(registrations.length),
      ...(logHead() ? [COPY.keys.head(logHead()!.treeSize, `${logHead()!.rootHash.slice(0, 16)}…`, logHead()!.indexedHeight)] : []),
    ],
    address,
  };
}

export function CheckAddress() {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const address = value.trim();
    if (!/^qor1[0-9a-z]{38,90}$/.test(address)) return setReport({ tone: "bad", headline: text.invalid, lines: [] });
    setBusy(true);
    setReport(null);
    try {
      setReport(await inspect(address));
    } catch (err) {
      setReport({ tone: "bad", headline: COPY.failed((err as Error).message), lines: [] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="check">
      <h2>{text.title}</h2>
      <p className="note">{text.context}</p>
      <form onSubmit={submit}>
        <input aria-label={text.label} placeholder="qor1…" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} autoCapitalize="none" autoCorrect="off" />
        <button type="submit" disabled={busy || !value.trim()} aria-busy={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" />{text.busy}</> : text.button}
        </button>
      </form>
      {report && (
        <div className={`panel ${report.tone}`} role="status">
          <p className="verdict">{report.headline}</p>
          {report.lines.map((line) => <p key={line}>{line}</p>)}
          {report.address && report.lines.length > 0 && <p className="note">{text.note}</p>}
          {report.address && <p><a href={`https://explore.qore.network/address/${report.address}?network=testnet`} target="_blank" rel="noreferrer">{report.address.slice(0, 12)}…{report.address.slice(-4)}</a></p>}
        </div>
      )}
    </section>
  );
}
