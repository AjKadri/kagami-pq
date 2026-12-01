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
let evm: Server;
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
  const anchorDir = mkdtempSync(join(tmpdir(), "anchor-"));
  writeFileSync(join(anchorDir, "status.json"), JSON.stringify({ at: "2026-12-02T06:00:00.000Z", ok: false, error: "window refused", operatorBalanceQor: 0.1 }));
  writeFileSync(join(anchorDir, "anchors.json"), JSON.stringify({ anchors: [{ treeSize: 5, tx: "0xabc" }] }));
  // A stand-in EVM node: one anchor of size 5 whose transaction reverted.
  const word = (n: number | string) => (typeof n === "number" ? n.toString(16) : n).padStart(64, "0");
  evm = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method } = JSON.parse(body);
    const result = method === "eth_call" ? `0x${word(5)}${word(9)}${word("ab")}${word("cd")}` : method === "eth_getBlockByNumber" ? { timestamp: "0x0" } : { status: "0x0" };
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  });
  const anchor = { contract: "0x34cff0d3356fd31feb50e69b45d5de5b9fbd4428", evmRpc: await listen(evm), dir: anchorDir };
  gateway = createGateway({ webRoot, rest: target, rpc: target, log: target, monitor: target, relay: target, anchor });
  base = await listen(gateway);
});
afterAll(() => {
  gateway.close();
  upstream.close();
  evm.close();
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
  it("shows the latest anchor with the chain's receipt, not our own record of it", async () => {
    expect(await (await fetch(`${base}/anchor.json`)).json()).toMatchObject({ latest: { treeSize: 5, block: 9, tx: "0xabc", receiptStatus: "reverted" } });
  });
  it("says on health when the last anchor failed, without calling the demo down", async () => {
    const health = (await (await fetch(`${base}/health.json`)).json()) as any;
    expect(health.ok).toBe(true);
    expect(health.anchor).toMatchObject({ summary: "last anchor: 2026-12-02T06:00:00.000Z (failed)", operatorNeedsTopUp: true });
    expect(await (await fetch(`${base}/health`)).text()).toContain("(failed)");
  });
  it("reports health from all three services", async () => {
    expect(await (await fetch(`${base}/health.json`)).json()).toMatchObject({ ok: true, log: { ok: true }, relay: { ok: true } });
  });
});
