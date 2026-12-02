/**
 * The one public server: the built web app, the three services, and a small
 * cache in front of the public chain endpoints so that many visitors do not
 * spend the per-IP rate limit.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { anchorHealth, anchorReport, type AnchorOptions } from "./anchor.js";

export interface GatewayOptions {
  webRoot: string;
  rest: string;
  rpc: string;
  log: string;
  monitor: string;
  relay: string;
  now?: () => number;
  anchor?: AnchorOptions;
}

const ADDRESS = "qor1[0-9a-z]{38,90}";
/** Only these chain reads are forwarded, each cached this long (ms). Nothing can be broadcast through here. */
const CHAIN_ROUTES: { prefix: "/lcd" | "/rpc"; path: RegExp; ttl: number }[] = [
  { prefix: "/rpc", path: /^\/status$/, ttl: 1000 },
  { prefix: "/rpc", path: /^\/header\?height=\d+$/, ttl: 3_600_000 },
  { prefix: "/lcd", path: new RegExp(`^/qorechain/pqc/v1/kem/${ADDRESS}$`), ttl: 1000 },
  { prefix: "/lcd", path: new RegExp(`^/qorechain/pqc/v1/account/${ADDRESS}$`), ttl: 30_000 },
];
const SERVICE_ROUTES = {
  "/log": /^(GET \/v1\/|POST \/v1\/cards$)/,
  "/monitor": /^GET \/v1\//,
  "/relay": /^(GET \/v1\/health$|(GET|POST) \/v1\/faucet$|GET \/v1\/progress\?id=[\w-]+$|POST \/v1\/demo\/[a-z]+\?id=[\w-]+$)/,
} as const;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };

const loopback = (a = "") => a === "::1" || a.startsWith("127.") || a.startsWith("::ffff:127.");

/** The visitor's address: trust a forwarded header only from a proxy on this machine. */
export function clientOf(req: IncomingMessage): string {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim();
  return loopback(req.socket.remoteAddress) && forwarded ? forwarded : (req.socket.remoteAddress ?? "?");
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

export function createGateway(options: GatewayOptions) {
  const now = options.now ?? Date.now;
  const cache = new Map<string, { until: number; value: Promise<{ status: number; body: string }> }>();

  function chain(url: string, ttl: number) {
    const hit = cache.get(url);
    if (hit && hit.until > now()) return hit.value;
    // Concurrent visitors share one upstream request.
    const value = fetch(url, { signal: AbortSignal.timeout(10_000) }).then(async (r) => ({ status: r.status, body: await r.text() }));
    cache.set(url, { until: now() + ttl, value });
    value.then((r) => r.status !== 200 && cache.delete(url), () => cache.delete(url));
    if (cache.size > 5000) cache.delete(cache.keys().next().value!);
    return value;
  }

  function forward(req: IncomingMessage, res: ServerResponse, target: string, path: string) {
    const url = new URL(path, target);
    const upstream = httpRequest(url, { method: req.method, headers: { ...req.headers, host: url.host, "x-forwarded-for": clientOf(req) } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    upstream.on("error", () => (res.headersSent ? res.end() : json(res, 502, { error: "service unavailable" })));
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }

  async function health() {
    const read = async (url: string) => {
      try {
        return (await (await fetch(url, { signal: AbortSignal.timeout(5000) })).json()) as Record<string, unknown>;
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    };
    const [log, monitor, relay] = await Promise.all([read(`${options.log}/v1/health`), read(`${options.monitor}/v1/health`), read(`${options.relay}/v1/health`)]);
    // Shown, but not part of `ok`: a missed anchor does not stop the demo working.
    const anchor = options.anchor ? await anchorHealth(options.anchor.dir) : undefined;
    return { ok: !!(log.ok && monitor.ok && relay.ok), checkedAt: new Date(now()).toISOString(), anchor, log, monitor, relay };
  }

  // Several chain reads per answer, so every visitor in a half minute shares one.
  let anchored: { until: number; value: ReturnType<typeof anchorReport> } | undefined;

  return createServer(async (req, res) => {
    try {
      const url = req.url ?? "/";
      if (url === "/health.json" || url === "/health") {
        const report = await health();
        const status = report.ok ? 200 : 503;
        if (url === "/health.json") return json(res, status, report);
        res.writeHead(status, { "content-type": TYPES[".html"]!, "cache-control": "no-store" });
        const anchorLine = report.anchor ? `<p>${report.anchor.summary.replace(/</g, "&lt;")}</p>` : "";
        const escaped = JSON.stringify(report, null, 2).replace(/</g, "&lt;");
        return res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="15"><title>KagamiPQ health</title><h1>${report.ok ? "OK" : "PROBLEM"}</h1>${anchorLine}<pre>${escaped}</pre>`);
      }

      if (url === "/anchor.json" && options.anchor) {
        if (!anchored || anchored.until <= now()) anchored = { until: now() + 30_000, value: anchorReport(options.anchor) };
        return json(res, 200, await anchored.value);
      }

      for (const prefix of ["/lcd", "/rpc"] as const) {
        if (!url.startsWith(`${prefix}/`)) continue;
        const path = url.slice(prefix.length);
        const route = CHAIN_ROUTES.find((r) => r.prefix === prefix && r.path.test(path));
        if (req.method !== "GET" || !route) return json(res, 403, { error: "not forwarded" });
        const answer = await chain((prefix === "/lcd" ? options.rest : options.rpc) + path, route.ttl);
        res.writeHead(answer.status, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(answer.body);
      }

      for (const [prefix, allowed] of Object.entries(SERVICE_ROUTES) as [keyof typeof SERVICE_ROUTES, RegExp][]) {
        if (!url.startsWith(`${prefix}/`)) continue;
        const path = url.slice(prefix.length);
        if (!allowed.test(`${req.method} ${path}`)) return json(res, 403, { error: "not forwarded" });
        return forward(req, res, options[prefix.slice(1) as "log" | "monitor" | "relay"], path);
      }

      if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "method not allowed" });
      const root = normalize(options.webRoot + sep);
      let file = normalize(join(root, decodeURIComponent(url.split("?")[0]!)));
      if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
      if (!existsSync(file)) return json(res, 404, { error: "the web app is not built" });
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        "cache-control": url.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      });
      return createReadStream(file).pipe(res);
    } catch (err) {
      if (!res.headersSent) json(res, 502, { error: (err as Error).message });
    }
  });
}
