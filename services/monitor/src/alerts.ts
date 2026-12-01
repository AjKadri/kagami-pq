/** Turn rule findings into alerts, with the R1 hold window. */
import { RuleState, type AddressState, type Finding, type LogEntry } from "kagami-pq";

export interface Alert extends Finding {
  id: string;
  message: string;
  /** When the monitor raised it; null for history replayed at startup. */
  at: number | null;
  /** R3 only: a card for the key has since been logged. */
  resolved?: boolean;
  /** R1 only: block time of the change, and when the hold ends (Unix ms). */
  blockTime?: number;
  holdUntil?: number;
}

const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-4)}`;

export function describe(f: Finding): string {
  if (f.rule === "R1") return `${short(f.address)} replaced its encryption key. Senders hold it back for a while; a team vault waits for an admin to approve it.`;
  if (f.rule === "R2") {
    return `${short(f.address)} registered a key first registered by ${short(f.firstHolder!)}. Secrets sealed to this address would be unreadable (hybrid mode) or delivered to the key's first owner (ML-KEM-only mode).`;
  }
  return `${short(f.address)} has a registered key with no signed recipient card in the log.`;
}

export class AlertBook {
  readonly state = new RuleState();
  readonly alerts: Alert[] = [];
  private listeners = new Set<(a: Alert) => void>();

  constructor(private readonly holdMs: number, private readonly blockTime: (height: number) => Promise<number>) {}

  subscribe(listener: (a: Alert) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  async add(index: number, entry: LogEntry, live: boolean): Promise<Alert[]> {
    const raised: Alert[] = [];
    if (entry.kind === "card") {
      for (const a of this.alerts) {
        if (a.rule === "R3" && a.address === entry.address && a.kemKeySha3 === entry.kemKeySha3 && !a.resolved) {
          a.resolved = true;
          if (live) for (const l of this.listeners) l(a);
        }
      }
    }
    for (const f of this.state.apply(index, entry)) {
      // Unbound keys that predate this monitor are a status, not news.
      if (!live && f.rule === "R3") continue;
      const alert: Alert = { ...f, id: `${f.rule}:${index}`, message: describe(f), at: null };
      if (live) {
        if (f.rule === "R1") await this.addHold(alert);
        alert.at = Date.now();
      }
      this.alerts.push(alert);
      if (live) for (const l of this.listeners) l(alert);
      raised.push(alert);
    }
    return raised;
  }

  /** Fill in the hold window for a change. If the block time cannot be read, hold from now: fail closed. */
  async addHold(alert: Alert) {
    if (alert.holdUntil) return;
    const time = await this.blockTime(alert.height).catch(() => null);
    if (time !== null) alert.blockTime = time;
    alert.holdUntil = (time ?? Date.now()) + this.holdMs;
  }

  async status(address: string): Promise<AddressState & { holdUntil: number | null; alerts: Alert[] }> {
    const state = this.state.status(address);
    const mine = this.alerts.filter((a) => a.address === address);
    let holdUntil: number | null = null;
    if (state.changed) {
      const alert = mine.find((a) => a.rule === "R1" && a.entryIndex === state.changed!.entryIndex);
      if (alert) {
        await this.addHold(alert);
        holdUntil = alert.holdUntil! > Date.now() ? alert.holdUntil! : null;
      }
    }
    return { ...state, holdUntil, alerts: mine };
  }
}
