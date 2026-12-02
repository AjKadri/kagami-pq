/**
 * The identity journey as a sequence of steps that can be stopped anywhere and started again: every step looks
 * at what is already true before it does anything, so a refresh or a retry never funds or registers twice.
 * The chain calls are passed in, so the page uses the real ones and the tests use fakes.
 */
export type SetupStep = "funding" | "pqc" | "kem" | "card";

export interface Deps {
  /** Ask the server to fund the address once. Returns the transfer. */
  fund(address: string): Promise<{ hash: string; already: boolean }>;
  balanceUqor(address: string): Promise<bigint>;
  registerPqcKey(): Promise<{ hash?: string }>;
  /** The ML-KEM key the chain holds for the address, if any, as a comparable string. */
  chainKeyId(): Promise<string | null>;
  ownKeyId(): string;
  registerKem(): Promise<{ hash: string }>;
  publishCard(): Promise<void>;
}

export class StepFailed extends Error {
  constructor(readonly step: SetupStep, readonly cause: unknown) {
    super(`${step}: ${(cause as Error)?.message ?? cause}`);
  }
}

/** Enough to carry a new account's first transaction. */
export const FUNDED_UQOR = 100_000n;

/** Run (or resume) the setup. `onStep` says which step is running; a failure names its step. */
export async function setup(deps: Deps, address: string, onStep: (step: SetupStep) => void = () => {}): Promise<{ fundingHash?: string }> {
  const run = async <T>(step: SetupStep, job: () => Promise<T>): Promise<T> => {
    onStep(step);
    try {
      return await job();
    } catch (err) {
      throw new StepFailed(step, err);
    }
  };
  let fundingHash: string | undefined;
  // Already holding the funds, from an earlier try or a refresh: do not ask the faucet again.
  if ((await run("funding", () => deps.balanceUqor(address))) < FUNDED_UQOR) {
    fundingHash = (await run("funding", () => deps.fund(address))).hash;
    // The faucet answers when the transfer is in a block; give the balance read a moment to follow.
    for (let i = 0; i < 20 && (await deps.balanceUqor(address)) < FUNDED_UQOR; i++) await new Promise((r) => setTimeout(r, 500));
  }
  await run("pqc", () => deps.registerPqcKey());
  if ((await run("kem", () => deps.chainKeyId())) !== deps.ownKeyId()) await run("kem", () => deps.registerKem());
  await run("card", () => deps.publishCard());
  return { fundingHash };
}

export interface AlertLike { rule: string; txHash: string; at: number | null; message: string }

/**
 * The monitor's alert for one specific transaction. Other alerts for the address (for example the "no card"
 * one raised between registering a key and posting its card) are not it, so only the transaction decides.
 */
export async function alertFor(
  txHash: string,
  rule: string,
  read: () => Promise<AlertLike[]>,
  options: { attempts?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<AlertLike | null> {
  const { attempts = 80, wait = (ms) => new Promise<void>((r) => setTimeout(r, ms)) } = options;
  for (let i = 0; i < attempts; i++) {
    const found = (await read().catch(() => [])).find((a) => a.rule === rule && a.txHash === txHash);
    if (found) return found;
    await wait(700);
  }
  return null;
}

/** Seconds from the press to the monitor raising the alert, never negative. */
export const secondsSince = (pressedAt: number, raisedAt: number | null): string | null =>
  raisedAt === null ? null : (Math.max(0, raisedAt - pressedAt) / 1000).toFixed(1);
