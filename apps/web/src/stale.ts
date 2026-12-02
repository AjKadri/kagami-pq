/** A log that is a few blocks behind usually catches up in seconds: wait and ask again before reporting it. */
export const STALE_RETRIES = 3;
export const STALE_WAIT_MS = 3000;

export interface StaleOptions {
  /** True while waiting between attempts, false when done. */
  onWaiting?: (waiting: boolean) => void;
  wait?: (ms: number) => Promise<void>;
  retries?: number;
}

/** Run `attempt`; while its result is stale, wait 3 s and run it again, up to 3 more times. Anything else returns at once. */
export async function untilFresh<T>(attempt: () => Promise<T>, stale: (result: T) => boolean, options: StaleOptions = {}): Promise<T> {
  const { onWaiting, wait = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), retries = STALE_RETRIES } = options;
  let result = await attempt();
  let waited = false;
  try {
    for (let i = 0; i < retries && stale(result); i++) {
      if (!waited) onWaiting?.(true);
      waited = true;
      await wait(STALE_WAIT_MS);
      result = await attempt();
    }
  } finally {
    if (waited) onWaiting?.(false);
  }
  return result;
}

/** Every refusal says the log is behind: nothing else is worth waiting for. */
export const allStale = (refused: { code: string }[]): boolean => refused.length > 0 && refused.every((r) => r.code === "log-stale");
