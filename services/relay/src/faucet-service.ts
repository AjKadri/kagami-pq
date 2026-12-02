/** Funds a new test identity once: validates, remembers who was funded, keeps a floor under the faucet's balance. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { rateLimiter } from "./limits.js";

export interface Faucet {
  address: string;
  balanceUqor(): Promise<bigint>;
  send(to: string, uqor: bigint): Promise<{ hash: string; height: number }>;
}

export interface FaucetOptions {
  faucet: Faucet;
  amountUqor: bigint;
  /** Never fund if the balance would end below this. */
  floorUqor: bigint;
  perClientPerHour: number;
  perDay: number;
  /** Remembered fundings, so a refresh or a restart never sends twice. */
  statePath?: string;
  now?: () => number;
}

export interface Funded { hash: string; height: number; at: number }
export type FaucetResult =
  | { status: 200; body: { ok: true; address: string; uqor: string; already: boolean; hash: string; height: number } }
  | { status: 400 | 429 | 502 | 503; body: { ok: false; error: string } };

const ADDRESS = /^qor1[0-9a-z]{38,90}$/;

export function createFaucetService(options: FaucetOptions) {
  const { faucet, amountUqor, floorUqor } = options;
  const allow = rateLimiter(options.perClientPerHour, options.perDay, options.now);
  const funded: Record<string, Funded> = options.statePath && existsSync(options.statePath) ? JSON.parse(readFileSync(options.statePath, "utf8")) : {};
  const inFlight = new Map<string, Promise<FaucetResult>>();
  let queue: Promise<unknown> = Promise.resolve();

  const remember = (address: string, value: Funded) => {
    funded[address] = value;
    if (options.statePath) {
      mkdirSync(dirname(options.statePath), { recursive: true });
      writeFileSync(options.statePath, JSON.stringify(funded));
    }
  };

  async function fund(address: string, client: string): Promise<FaucetResult> {
    const before = funded[address];
    if (before) return { status: 200, body: { ok: true, address, uqor: amountUqor.toString(), already: true, hash: before.hash, height: before.height } };
    // One transfer at a time: the faucet account has one sequence number.
    const done = queue.then(async (): Promise<FaucetResult> => {
      const again = funded[address];
      if (again) return { status: 200, body: { ok: true, address, uqor: amountUqor.toString(), already: true, hash: again.hash, height: again.height } };
      let balance: bigint;
      try {
        balance = await faucet.balanceUqor();
      } catch {
        return { status: 502, body: { ok: false, error: "could not read the faucet's balance, try again" } };
      }
      if (balance - amountUqor < floorUqor) return { status: 503, body: { ok: false, error: "the test faucet is empty for now" } };
      if (!allow(client)) return { status: 429, body: { ok: false, error: "two test identities per visitor per hour, and a daily limit for everyone: try again later" } };
      try {
        const sent = await faucet.send(address, amountUqor);
        remember(address, { ...sent, at: (options.now ?? Date.now)() });
        return { status: 200, body: { ok: true, address, uqor: amountUqor.toString(), already: false, hash: sent.hash, height: sent.height } };
      } catch (err) {
        console.error("faucet:", (err as Error).message);
        // Nothing was sent, so the visitor keeps their slot and can retry at once.
        allow.refund(client);
        return { status: 502, body: { ok: false, error: "the transfer did not go through, try again" } };
      }
    });
    queue = done.catch(() => undefined);
    return done;
  }

  return {
    async request(address: unknown, client: string): Promise<FaucetResult> {
      if (typeof address !== "string" || !ADDRESS.test(address)) return { status: 400, body: { ok: false, error: "that is not a QoreChain address" } };
      const running = inFlight.get(address);
      if (running) return running;
      const job = fund(address, client).finally(() => inFlight.delete(address));
      inFlight.set(address, job);
      return job;
    },
    async status() {
      const balance = await faucet.balanceUqor();
      const remaining = balance - floorUqor;
      return {
        address: faucet.address,
        balanceQor: Number(balance) / 1e6,
        // Fewer than five identities left above the floor.
        lowBalance: remaining < amountUqor * 5n,
        empty: remaining < amountUqor,
        fundedTotal: Object.keys(funded).length,
      };
    },
  };
}
export type FaucetService = ReturnType<typeof createFaucetService>;
