import { describe, expect, it } from "vitest";
import { allStale, STALE_WAIT_MS, untilFresh } from "../src/stale.js";

type Result = { envelope: string | null; refused: { code: string; reason: string }[] };
const stale: Result = { envelope: null, refused: [{ code: "log-stale", reason: "the log is 11 blocks behind the chain" }] };
const sealed: Result = { envelope: "qoreseal:abc", refused: [] };

/** Answers from a script, and records what the page would show and how long it waited. */
function run(script: Result[]) {
  const events: string[] = [];
  const waits: number[] = [];
  let calls = 0;
  const result = untilFresh(async () => script[Math.min(calls++, script.length - 1)]!, (r) => allStale(r.refused), {
    onWaiting: (w) => events.push(w ? "waiting line shown" : "waiting line hidden"),
    wait: async (ms) => { waits.push(ms); events.push("waited"); },
  });
  return { result, events, waits, calls: () => calls };
}

describe("a log that is behind", () => {
  it("shows the waiting line, then the real result once the log catches up", async () => {
    const r = run([stale, sealed]);
    expect(await r.result).toBe(sealed);
    expect(r.events).toEqual(["waiting line shown", "waited", "waiting line hidden"]);
    expect(r.waits).toEqual([STALE_WAIT_MS]);
    expect(r.calls()).toBe(2);
  });

  it("still stale after three retries (four attempts): gives the stale reason, having waited 3 s each time", async () => {
    const r = run([stale, stale, stale, stale, sealed]);
    const result = await r.result;
    expect(result.envelope).toBeNull();
    expect(result.refused[0]).toEqual({ code: "log-stale", reason: "the log is 11 blocks behind the chain" });
    expect(r.calls()).toBe(4);
    expect(r.waits).toEqual([3000, 3000, 3000]);
    expect(r.events.filter((e) => e === "waiting line shown")).toHaveLength(1);
    expect(r.events.at(-1)).toBe("waiting line hidden");
  });

  it("does not wait for any other refusal, or for a success", async () => {
    for (const first of [sealed, { envelope: null, refused: [{ code: "unbound", reason: "no card" }] }, { envelope: null, refused: [{ code: "no-key", reason: "none" }] }]) {
      const r = run([first]);
      expect(await r.result).toBe(first);
      expect(r.events).toEqual([]);
      expect(r.calls()).toBe(1);
    }
  });

  it("a mixed refusal is not waited for: only a log that is behind for everyone is", () => {
    expect(allStale([{ code: "log-stale" }, { code: "unbound" }])).toBe(false);
    expect(allStale([])).toBe(false);
  });
});
