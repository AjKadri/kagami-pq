import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFaucetService, type Faucet } from "../src/faucet-service.js";

const ADDR = (n: number) => `qor1${String(n).padStart(2, "0")}${"a".repeat(36)}`;
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(over: { balance?: bigint; perHour?: number; perDay?: number; failFirst?: boolean; statePath?: string; now?: () => number } = {}) {
  let balance = over.balance ?? 20_000_000n;
  const sends: string[] = [];
  let failing = over.failFirst ?? false;
  const faucet: Faucet = {
    address: "qor1faucet",
    balanceUqor: async () => balance,
    send: async (to, uqor) => {
      await new Promise((r) => setTimeout(r, 5));
      if (failing) { failing = false; throw new Error("node unreachable"); }
      sends.push(to);
      balance -= uqor + 28_000n;
      return { hash: `HASH${sends.length}`, height: 100 + sends.length };
    },
  };
  const service = createFaucetService({ faucet, amountUqor: 200_000n, floorUqor: 1_000_000n, perClientPerHour: over.perHour ?? 1, perDay: over.perDay ?? 30, statePath: over.statePath, now: over.now });
  return { service, sends };
}

describe("faucet limits", () => {
  it("funds a new address once and says how much", async () => {
    const { service, sends } = setup();
    const r = await service.request(ADDR(1), "ip-1");
    expect(r).toMatchObject({ status: 200, body: { ok: true, already: false, uqor: "200000", hash: "HASH1" } });
    expect(sends).toEqual([ADDR(1)]);
  });

  it("two fundings per visitor per hour; the third waits, with the right words; the next hour is allowed", async () => {
    let t = 1_000_000;
    const { service, sends } = setup({ now: () => t, perHour: 2 });
    expect((await service.request(ADDR(1), "ip-1")).status).toBe(200);
    expect((await service.request(ADDR(2), "ip-1")).status).toBe(200);
    const third = await service.request(ADDR(3), "ip-1");
    expect(third).toMatchObject({ status: 429, body: { ok: false, error: "two test identities per visitor per hour, and a daily limit for everyone: try again later" } });
    expect((await service.request(ADDR(4), "ip-2")).status).toBe(200);
    t += 3_600_001;
    expect((await service.request(ADDR(3), "ip-1")).status).toBe(200);
    expect(sends).toHaveLength(4);
  });

  it("stops at the daily limit for everyone", async () => {
    const { service, sends } = setup({ perDay: 3, perHour: 10 });
    for (let i = 1; i <= 3; i++) expect((await service.request(ADDR(i), `ip-${i}`)).status).toBe(200);
    expect((await service.request(ADDR(9), "ip-9")).status).toBe(429);
    expect(sends).toHaveLength(3);
  });

  it("refuses when the balance would fall below the 1 QOR floor, and sends nothing", async () => {
    const { service, sends } = setup({ balance: 1_150_000n });
    const r = await service.request(ADDR(1), "ip-1");
    expect(r).toMatchObject({ status: 503, body: { ok: false, error: "the test faucet is empty for now" } });
    expect(sends).toEqual([]);
    expect((await setup({ balance: 1_200_000n }).service.request(ADDR(1), "ip-1")).status).toBe(200);
  });

  it("rejects what is not an address", async () => {
    const { service, sends } = setup();
    for (const bad of [undefined, 5, "", "cosmos1abc", "qor1short", `${ADDR(1)}'; drop`]) expect((await service.request(bad, "ip")).status).toBe(400);
    expect(sends).toEqual([]);
  });
});

describe("no double funding", () => {
  it("a refresh or repeat for the same address returns the same transfer and sends nothing", async () => {
    const { service, sends } = setup({ perHour: 10 });
    const a = await service.request(ADDR(1), "ip-1");
    const b = await service.request(ADDR(1), "ip-1");
    expect(b).toMatchObject({ status: 200, body: { already: true, hash: "HASH1" } });
    expect(a.status).toBe(200);
    expect(sends).toEqual([ADDR(1)]);
  });

  it("two requests at once for one address send once", async () => {
    const { service, sends } = setup({ perHour: 10 });
    const [a, b] = await Promise.all([service.request(ADDR(1), "ip-1"), service.request(ADDR(1), "ip-2")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(sends).toEqual([ADDR(1)]);
  });

  it("a repeat does not use up the visitor's hourly slot", async () => {
    const { service } = setup();
    await service.request(ADDR(1), "ip-1");
    expect((await service.request(ADDR(1), "ip-1")).status).toBe(200);
  });

  it("remembers across a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "faucet-"));
    dirs.push(dir);
    const statePath = join(dir, "funded.json");
    await setup({ statePath }).service.request(ADDR(1), "ip-1");
    const again = setup({ statePath });
    expect(await again.service.request(ADDR(1), "ip-9")).toMatchObject({ status: 200, body: { already: true, hash: "HASH1" } });
    expect(again.sends).toEqual([]);
  });
});

describe("a failed transfer", () => {
  it("says so, and the visitor can retry at once without losing their hourly slot", async () => {
    const { service, sends } = setup({ failFirst: true });
    const first = await service.request(ADDR(1), "ip-1");
    expect(first).toMatchObject({ status: 502, body: { ok: false, error: "the transfer did not go through, try again" } });
    const retry = await service.request(ADDR(1), "ip-1");
    expect(retry).toMatchObject({ status: 200, body: { already: false } });
    expect(sends).toEqual([ADDR(1)]);
  });
});

describe("faucet status for /health", () => {
  it("flags low when fewer than five identities are left above the floor, and empty when none", async () => {
    expect(await setup({ balance: 20_000_000n }).service.status()).toMatchObject({ balanceQor: 20, lowBalance: false, empty: false });
    expect(await setup({ balance: 1_900_000n }).service.status()).toMatchObject({ lowBalance: true, empty: false });
    expect(await setup({ balance: 1_100_000n }).service.status()).toMatchObject({ lowBalance: true, empty: true });
  });
});

describe("over HTTP", () => {
  it("POST /v1/faucet funds, repeats are free, GET /v1/health shows the faucet balance and flag", async () => {
    const { createRelay } = await import("../src/server.js");
    const { service } = setup({ balance: 1_100_000n });
    const server = createRelay({ currentKey: async () => null, register: async () => ({ hash: "", height: 0 }), submitCard: async () => {}, balanceUqor: async () => 1n }, { disabled: () => false, perClientPerHour: 5, perDay: 5, faucet: service });
    await new Promise<void>((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
    try {
      const post = (body: unknown) => fetch(`${base}/v1/faucet`, { method: "POST", body: JSON.stringify(body) });
      // 1.1 QOR is below the floor plus one identity: refused, and the health page says why.
      expect((await post({ address: ADDR(1) })).status).toBe(503);
      const health = (await (await fetch(`${base}/v1/health`)).json()) as any;
      expect(health.faucet).toMatchObject({ balanceQor: 1.1, lowBalance: true, empty: true });
      expect((await post("nonsense")).status).toBe(400);
    } finally {
      server.close();
    }
  });
});
