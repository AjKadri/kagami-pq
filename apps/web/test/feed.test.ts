import { describe, expect, it } from "vitest";
import { openFeed, type FeedAlert, type FeedEnv } from "../src/feed.js";

interface Alert extends FeedAlert { rule: string }
const alert = (id: string, at: number): Alert => ({ id, at, rule: "R1" });

/** A page whose visibility, alert stream and monitor history the test controls. */
function page(history: Alert[] = []) {
  let hidden = false;
  let clock = 1_000_000;
  const visibility: (() => void)[] = [];
  const hides: (() => void)[] = [];
  const sources: { closed: boolean; emit(a: Alert): void }[] = [];
  const env: FeedEnv = {
    hidden: () => hidden,
    onVisibility: (cb) => (visibility.push(cb), () => visibility.splice(visibility.indexOf(cb), 1)),
    onPageHide: (cb) => (hides.push(cb), () => hides.splice(hides.indexOf(cb), 1)),
    openSource: () => {
      let listener: (e: { data: string }) => void = () => {};
      const source = { closed: false, emit: (a: Alert) => !source.closed && listener({ data: JSON.stringify(a) }) };
      sources.push(source);
      return { addEventListener: (_t, l) => (listener = l), close: () => (source.closed = true) };
    },
    recent: async () => [...history].reverse(),
    now: () => clock,
  };
  return {
    env, history, sources,
    advance: (ms: number) => (clock += ms),
    hide() { hidden = true; visibility.forEach((cb) => cb()); },
    show() { hidden = false; visibility.forEach((cb) => cb()); },
    live: () => sources.filter((s) => !s.closed).length,
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the alert feed", () => {
  it("shows an alert raised while the page was hidden when the page comes back", async () => {
    const p = page();
    const got: [string, boolean][] = [];
    openFeed<Alert>((a, { missed }) => got.push([a.id, missed]), p.env);
    p.hide();
    expect(p.live()).toBe(0); // nothing is left open to be cut off
    p.advance(10_000);
    p.history.push(alert("R1:1", 1_005_000)); // raised by the monitor while hidden
    p.show();
    await settle();
    expect(got).toEqual([["R1:1", true]]);
    expect(p.live()).toBe(1);
  });

  it("delivers each alert once across three hide and show cycles", async () => {
    const p = page();
    const got: string[] = [];
    openFeed<Alert>((a) => got.push(a.id), p.env);
    p.sources[0]!.emit(alert("R1:1", 1_000_100)); // streamed while visible
    p.history.push(alert("R1:1", 1_000_100));
    for (let i = 0; i < 3; i++) {
      p.hide();
      p.advance(2_000);
      p.show();
      await settle();
    }
    expect(got).toEqual(["R1:1"]);
  });

  it("does not replay history older than the hidden stretch", async () => {
    const p = page([alert("R1:old", 100)]);
    const got: string[] = [];
    openFeed<Alert>((a) => got.push(a.id), p.env);
    p.hide();
    p.advance(60_000);
    p.history.push(alert("R1:new", 1_030_000));
    p.show();
    await settle();
    expect(got).toEqual(["R1:new"]);
  });

  it("keeps working when the history cannot be fetched, and stops for good when closed", async () => {
    const p = page();
    p.env.recent = async () => { throw new Error("offline"); };
    const got: string[] = [];
    const stop = openFeed<Alert>((a) => got.push(a.id), p.env);
    p.hide();
    p.show();
    await settle();
    expect(p.live()).toBe(1);
    stop();
    expect(p.live()).toBe(0);
    p.hide();
    p.show();
    expect(p.live()).toBe(0);
  });
});
