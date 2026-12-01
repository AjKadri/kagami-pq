/**
 * The monitor's live alert stream, held open only while the page can be seen.
 * A stream left open on a hidden or closing page is cut off by the browser and
 * logged as a failed request, so we close it ourselves first. Alerts raised
 * while it was closed are fetched from the monitor's history on return, and
 * each alert is delivered once.
 */
export interface FeedAlert { id: string; at: number | null }
export interface FeedMeta {
  /** True when the alert was fetched on return rather than streamed. */
  missed: boolean;
}

/** Everything the feed touches in the browser, so it can be tested without one. */
export interface FeedEnv {
  hidden(): boolean;
  /** Called when the page is hidden or shown. Returns how to stop listening. */
  onVisibility(callback: () => void): () => void;
  onPageHide(callback: () => void): () => void;
  openSource(): { addEventListener(type: "alert", listener: (event: { data: string }) => void): void; close(): void };
  /** The monitor's recent alerts, newest first. */
  recent(): Promise<FeedAlert[]>;
  now(): number;
}

const browser: FeedEnv = {
  hidden: () => document.visibilityState === "hidden",
  onVisibility: (callback) => {
    document.addEventListener("visibilitychange", callback);
    return () => document.removeEventListener("visibilitychange", callback);
  },
  onPageHide: (callback) => {
    window.addEventListener("pagehide", callback);
    return () => window.removeEventListener("pagehide", callback);
  },
  openSource: () => new EventSource("/monitor/v1/feed") as unknown as ReturnType<FeedEnv["openSource"]>,
  recent: async () => {
    const res = await fetch("/monitor/v1/alerts?limit=100");
    if (!res.ok) throw new Error(`the monitor answered HTTP ${res.status}`);
    return ((await res.json()) as { alerts: FeedAlert[] }).alerts;
  },
  now: () => Date.now(),
};

/** Alerts this far before the page was hidden are also checked: the two clocks need not agree to the second. */
const MARGIN_MS = 30_000;

export function openFeed<A extends FeedAlert>(onAlert: (alert: A, meta: FeedMeta) => void, env: FeedEnv = browser): () => void {
  let source: ReturnType<FeedEnv["openSource"]> | null = null;
  let hiddenAt: number | null = null;
  let stopped = false;
  const seen = new Set<string>();
  const deliver = (alert: A, missed: boolean) => {
    if (seen.has(alert.id)) return;
    seen.add(alert.id);
    onAlert(alert, { missed });
  };
  const open = () => {
    if (source || stopped || env.hidden()) return;
    source = env.openSource();
    source.addEventListener("alert", (event) => deliver(JSON.parse(event.data) as A, false));
  };
  const close = () => {
    source?.close();
    source = null;
  };
  const onVisibility = () => {
    if (env.hidden()) {
      hiddenAt ??= env.now();
      close();
      return;
    }
    open();
    if (hiddenAt === null) return;
    const since = hiddenAt - MARGIN_MS;
    hiddenAt = null;
    // A failed fetch is not worth an error: the next return, or the step's own history lookup, tries again.
    void env.recent().then((alerts) => {
      if (stopped) return;
      for (const alert of [...alerts].reverse()) if (alert.at !== null && alert.at >= since) deliver(alert as A, true);
    }).catch(() => {});
  };
  const stopVisibility = env.onVisibility(onVisibility);
  const stopHide = env.onPageHide(close);
  open();
  return () => {
    stopped = true;
    stopVisibility();
    stopHide();
    close();
  };
}
