/** The latest tree head on chain, and how to check it without trusting this site. */
import { useEffect, useState } from "react";
import { rootAt } from "./vault.js";

interface Report {
  contract: string;
  latest: { treeSize: number; block: number; rootHash: string; time: string | null; tx: string | null; receiptStatus: "success" | "reverted" | null } | null;
  lastRun: { at: string; ok: boolean } | null;
}

const explorer = (path: string) => `https://explore.qore.network/${path}?network=testnet`;
const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
const VERIFY = `git clone https://github.com/AjKadri/kagami-pq
cd kagami-pq && pnpm install
pnpm --filter kagami-anchor check`;

export function Anchor() {
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const load = () =>
      fetch("/anchor.json")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
        .then((body: Report) => { setReport(body); setFailed(false); })
        .catch(() => setFailed(true));
    void load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, []);

  const latest = report?.latest;
  const mine = latest ? rootAt(latest.treeSize) : null;
  return (
    <>
    <section className="anchor">
      <h2>Anchored on chain</h2>
      {!latest ? <p>{failed || report ? "The anchor could not be read from the chain just now." : "Reading the anchor…"}</p> : (
        <>
          <p>
            Latest anchor: <strong>{latest.treeSize} entries</strong>
            {latest.time && <>, {utc(latest.time)}</>}, block {latest.block}
          </p>
          <p>
            {latest.tx ? (
              <>EVM receipt: <strong className={latest.receiptStatus === "success" ? "good" : "bad"}>{latest.receiptStatus ?? "not available"}</strong>
                {" "}· <a href={explorer(`tx/${latest.tx}`)} target="_blank" rel="noreferrer">tx {latest.tx.slice(0, 12)}…</a></>
            ) : "No transaction is on record here for this anchor."}
            {" "}· <a href={explorer(`address/${report!.contract}`)} target="_blank" rel="noreferrer">contract</a>
          </p>
          {mine !== null && (
            <p className={mine === latest.rootHash ? "good" : "bad"}>
              {mine === latest.rootHash
                ? "The log this browser downloaded gives the same root."
                : "WARNING: the log this browser downloaded does not give the anchored root."}
            </p>
          )}
        </>
      )}
      {report?.lastRun && !report.lastRun.ok && <p className="bad">The scheduled anchor run at {utc(report.lastRun.at)} failed; this is the last one that worked.</p>}
    </section>
    <section className="verify">
      <h2>Verify it yourself</h2>
      <p>Do not take this page's word for it. This reads the contract directly, with no wallet or keys (Node 22+ and pnpm):</p>
      <pre><code>{VERIFY}</code></pre>
    </section>
    </>
  );
}
