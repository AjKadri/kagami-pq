/** HTTP front of the relay: one action at a time, deduplicated, rate limited, with a kill switch. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { ACTIONS, runAction, type Action, type Step } from "./actions.js";
import type { DemoChain } from "./chain.js";

export interface RelayOptions {
  disabled(): boolean;
  /** Actions per client per hour, and for everyone per day. */
  perClientPerHour: number;
  perDay: number;
  clientOf?: (req: IncomingMessage) => string;
}

type Outcome = { status: number; body: { ok: boolean; action: Action; steps?: Step[]; error?: string } };

export function createRelay(chain: DemoChain, options: RelayOptions) {
  const requests = new Map<string, Promise<Outcome>>();
  const perClient = new Map<string, number[]>();
  let today: number[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  let pending: Action | null = null;

  const allow = (who: string) => {
    const now = Date.now();
    const mine = (perClient.get(who) ?? []).filter((t) => now - t < 3_600_000);
    today = today.filter((t) => now - t < 86_400_000);
    if (mine.length >= options.perClientPerHour || today.length >= options.perDay) return false;
    perClient.set(who, [...mine, now]);
    today.push(now);
    return true;
  };

  const run = (action: Action): Promise<Outcome> => {
    // Accounts have one sequence number each: never two sends at once.
    const next = queue.then(async (): Promise<Outcome> => {
      pending = action;
      try {
        return { status: 200, body: { ok: true, action, steps: await runAction(chain, action) } };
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
    if (req.method === "GET" && path === "/v1/health") return send(res, 200, { ok: !options.disabled(), disabled: options.disabled(), pending });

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
      outcome = run(action);
      requests.set(id, outcome);
      if (requests.size > 500) requests.delete(requests.keys().next().value!);
    }
    const { status, body } = await outcome;
    send(res, status, body);
  });
}
