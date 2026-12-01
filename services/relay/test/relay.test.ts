import type { AddressInfo } from "node:net";
import { keyFingerprint } from "kagami-pq";
import { afterEach, describe, expect, it } from "vitest";
import type { DemoChain } from "../src/chain.js";
import { createRelay, type RelayOptions } from "../src/server.js";

const servers: { close(): void }[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));

async function relay(options: Partial<RelayOptions> = {}) {
  const keys = new Map<string, Uint8Array>();
  const sent: string[] = [];
  const chain: DemoChain = {
    currentKey: async (who) => (keys.has(who) ? { publicKey: keys.get(who)!, sha3: keyFingerprint(keys.get(who)!) } : null),
    register: async (who, k, onSent) => {
      onSent?.(`H${sent.length + 1}`);
      await new Promise((r) => setTimeout(r, options.autoResetMs ? 20 : 100));
      keys.set(who, k);
      sent.push(who);
      return { hash: `H${sent.length}`, height: sent.length };
    },
    submitCard: async () => {},
    balanceUqor: async () => 1n,
  };
  const server = createRelay(chain, { disabled: () => false, perClientPerHour: 3, perDay: 10, ...options });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (action: string, id: string) => {
    const res = await fetch(`${base}/v1/demo/${action}?id=${id}`, { method: "POST" });
    return { status: res.status, body: (await res.json()) as any };
  };
  const progress = async (id: string) => ((await (await fetch(`${base}/v1/progress?id=${id}`)).json()) as any).sent;
  return { post, sent, progress };
}

describe("relay", () => {
  it("sends once for a double click with the same request id", async () => {
    const { post, sent } = await relay();
    const [a, b] = await Promise.all([post("swap", "request-1"), post("swap", "request-1")]);
    expect(a.body).toEqual(b.body);
    expect(sent).toEqual(["cole"]);
  });
  it("shows a transaction hash while the block is still pending", async () => {
    const { post, progress, sent } = await relay();
    const done = post("swap", "request-1");
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toEqual([]);
    expect(await progress("request-1")).toEqual([{ persona: "cole", hash: "H1" }]);
    await done;
  });
  it("swaps Bea's key, copies Cole's, and reset puts both back", async () => {
    const { post, sent } = await relay({ perClientPerHour: 20 });
    await post("reset", "request-0");
    const before = sent.length;
    expect((await post("swapbea", "request-1")).body.steps[0].persona).toBe("bea");
    expect((await post("copycole", "request-2")).body.steps[0].what).toContain("copy of Cole's");
    await post("reset", "request-3");
    expect(sent.slice(before, -2)).toEqual(["bea", "mallory"]);
    expect(sent.slice(-2).sort()).toEqual(["bea", "mallory"]);
  });
  it("sends nothing when the chain already shows the result", async () => {
    const { post, sent } = await relay();
    await post("swap", "request-1");
    const again = await post("swap", "request-2");
    expect(again.body.steps[0].tx).toBeUndefined();
    expect(sent).toHaveLength(1);
  });
  it("resets by itself after an idle spell, once", async () => {
    const { post, sent } = await relay({ autoResetMs: 60 });
    await post("swap", "request-1");
    await new Promise((r) => setTimeout(r, 500));
    expect(sent.filter((w) => w === "cole").length).toBe(2);
    const after = sent.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(sent.length).toBe(after);
  });
  it("rate limits and honours the kill switch", async () => {
    const limited = await relay({ perClientPerHour: 1 });
    expect((await limited.post("swap", "request-1")).status).toBe(200);
    expect((await limited.post("recover", "request-2")).status).toBe(429);
    const off = await relay({ disabled: () => true });
    expect((await off.post("swap", "request-3")).status).toBe(503);
    expect(off.sent).toEqual([]);
  });
});
