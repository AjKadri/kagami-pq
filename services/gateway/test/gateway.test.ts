import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGateway } from "../src/gateway.js";

const address = "qor1kgvrt439p058pvfvvzgtwd2uw3z9979sxw66mk";
let upstreamHits = 0;
let upstream: Server;
let gateway: Server;
let base: string;
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

beforeAll(async () => {
  upstream = createServer((req, res) => {
    upstreamHits++;
    res.end(JSON.stringify({ ok: true, path: req.url, from: req.headers["x-forwarded-for"] }));
  });
  const target = await listen(upstream);
  const webRoot = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(webRoot, "index.html"), "<p>app</p>");
  gateway = createGateway({ webRoot, rest: target, rpc: target, log: target, monitor: target, relay: target });
  base = await listen(gateway);
});
afterAll(() => {
  gateway.close();
  upstream.close();
});

describe("gateway", () => {
  it("caches chain reads and shares one upstream request", async () => {
    const before = upstreamHits;
    await Promise.all(Array.from({ length: 10 }, () => fetch(`${base}/lcd/qorechain/pqc/v1/kem/${address}`)));
    expect(upstreamHits - before).toBe(1);
  });
  it("forwards only the listed reads and actions", async () => {
    expect((await fetch(`${base}/rpc/broadcast_tx_sync?tx=0x00`)).status).toBe(403);
    expect((await fetch(`${base}/lcd/cosmos/tx/v1beta1/txs`, { method: "POST" })).status).toBe(403);
    expect((await fetch(`${base}/relay/v1/other`, { method: "POST" })).status).toBe(403);
    expect((await fetch(`${base}/monitor/v1/health`)).status).toBe(200);
  });
  it("tells services who the visitor is", async () => {
    const res = await fetch(`${base}/relay/v1/demo/swap?id=abcdefgh`, { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" } });
    expect(await res.json()).toMatchObject({ path: "/v1/demo/swap?id=abcdefgh", from: "203.0.113.9" });
  });
  it("serves the app and does not leave its folder", async () => {
    expect(await (await fetch(`${base}/`)).text()).toBe("<p>app</p>");
    expect(await (await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).text()).toBe("<p>app</p>");
  });
  it("reports health from all three services", async () => {
    expect(await (await fetch(`${base}/health.json`)).json()).toMatchObject({ ok: true, log: { ok: true }, relay: { ok: true } });
  });
});
