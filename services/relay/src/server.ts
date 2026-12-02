/** HTTP front of the relay: one action at a time, deduplicated, rate limited, with a kill switch. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { ACTIONS, runAction, type Action, type Step } from "./actions.js";
import type { DemoChain } from "./chain.js";
import type { FaucetService } from "./faucet-service.js";
import { rateLimiter } from "./limits.js";

export interface RelayOptions {
  disabled(): boolean;
  /** Actions per client per hour, and for everyone per day. */
  perClientPerHour: number;
  perDay: number;
  clientOf?: (req: IncomingMessage) => string;
  /** QOR the demo accounts have left, for the health page. */
  balances?: () => Promise<Record<string, number>>;
  /** Put the demo back after this long with no action. 0 or absent: never. */
  autoResetMs?: number;
  /** Funds new test identities; absent when no faucet is configured. */
  faucet?: FaucetService;
}

type Outcome = { status: number; body: { ok: boolean; action: Action; steps?: Step[]; error?: string } };

export function createRelay(chain: DemoChain, options: RelayOptions) {
  const requests = new Map<string, Promise<Outcome>>();
  /** Hashes the node has accepted, per request, so a page can link them before the block lands. */
  const progress = new Map<string, { persona: string; hash: string }[]>();
  const allow = rateLimiter(options.perClientPerHour, options.perDay);
  let queue: Promise<unknown> = Promise.resolve();
  let pending: Action | null = null;

  const run = (action: Action, id?: string): Promise<Outcome> => {
    // Accounts have one sequence number each: never two sends at once.
    const next = queue.then(async (): Promise<Outcome> => {
      pending = action;
      lastAction = Date.now();
      // Set before sending: a half-finished action still needs cleaning up.
      if (action !== "reset") dirty = true;
      try {
        const steps = await runAction(chain, action, (persona, hash) => {
          if (id) progress.get(id)?.push({ persona, hash });
        });
        if (action === "reset") dirty = false;
        return { status: 200, body: { ok: true, action, steps } };
      } catch (err) {
        console.error(`relay ${action}:`, (err as Error).message);
        return { status: 502, body: { ok: false, action, error: (err as Error).message.slice(0, 400) } };
      } finally {
        pending = null;
      }
    });
    queue = next;
    return next;
  };

  // A visitor's attack should not greet the next one hours later.
  let dirty = false;
  let lastAction = Date.now();
  if (options.autoResetMs) {
    const timer = setInterval(() => {
      if (dirty && !pending && !options.disabled() && Date.now() - lastAction >= options.autoResetMs!) void run("reset");
    }, Math.min(options.autoResetMs, 30_000));
    timer.unref();
  }

  let cached: { at: number; value: Record<string, number> } | undefined;
  async function funds() {
    if (!options.balances) return undefined;
    if (!cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), value: await options.balances() };
    return cached.value;
  }

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  return createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://relay").pathname;
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST" });
      return res.end();
    }
    if (path === "/v1/faucet") {
      if (!options.faucet) return send(res, 404, { error: "no faucet here" });
      if (req.method === "GET") return send(res, 200, await options.faucet.status().catch(() => ({ error: "faucet balance unavailable" })));
      if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
      if (options.disabled()) return send(res, 503, { ok: false, error: "the test faucet is switched off" });
      let address: unknown;
      try {
        address = JSON.parse(await readBody(req)).address;
      } catch {
        return send(res, 400, { ok: false, error: "send {\"address\": \"qor1…\"}" });
      }
      const { status, body } = await options.faucet.request(address, options.clientOf?.(req) ?? req.socket.remoteAddress ?? "?");
      return send(res, status, body);
    }

    if (req.method === "GET" && path === "/v1/health") {
      const balancesQor = await funds().catch(() => undefined);
      const faucet = options.faucet ? await options.faucet.status().catch(() => ({ error: "unavailable" })) : undefined;
      // One registration costs about 0.04 QOR.
      const low = Object.entries(balancesQor ?? {}).filter(([, qor]) => qor < 0.2).map(([who]) => who);
      return send(res, 200, { ok: !options.disabled() && !low.length, disabled: options.disabled(), pending, balancesQor, lowBalance: low, faucet });
    }

    if (req.method === "GET" && path === "/v1/progress") {
      const asked = new URL(req.url!, "http://relay").searchParams.get("id") ?? "";
      return send(res, 200, { sent: progress.get(asked) ?? [] });
    }

    const action = /^\/v1\/demo\/([a-z]+)$/.exec(path)?.[1] as Action | undefined;
    if (req.method !== "POST" || !action || !ACTIONS.includes(action)) return send(res, 404, { error: "not found" });
    if (options.disabled()) return send(res, 503, { ok: false, action, error: "the demo relay is switched off" });
    const id = new URL(req.url!, "http://relay").searchParams.get("id") ?? "";
    if (!/^[\w-]{8,64}$/.test(id)) return send(res, 400, { error: 'pass a request id: ?id=<8-64 characters>' });

    let outcome = requests.get(id);
    if (!outcome) {
      if (!allow(options.clientOf?.(req) ?? req.socket.remoteAddress ?? "?")) {
        return send(res, 429, { ok: false, action, error: "the demo's transaction limit is reached, try again later" });
      }
      progress.set(id, []);
      outcome = run(action, id);
      requests.set(id, outcome);
      if (requests.size > 500) {
        const oldest = requests.keys().next().value!;
        requests.delete(oldest);
        progress.delete(oldest);
      }
    }
    const { status, body } = await outcome;
    send(res, status, body);
  });
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2000) throw new RangeError("body too large");
  }
  return body;
}
