/** Per-client hourly and everyone's daily limit, shared by the demo actions and the faucet. */
export function rateLimiter(perClientPerHour: number, perDay: number, now: () => number = Date.now) {
  const perClient = new Map<string, number[]>();
  let today: number[] = [];
  const allow = (who: string): boolean => {
    const t = now();
    const mine = (perClient.get(who) ?? []).filter((at) => t - at < 3_600_000);
    today = today.filter((at) => t - at < 86_400_000);
    if (mine.length >= perClientPerHour || today.length >= perDay) return false;
    perClient.set(who, [...mine, t]);
    today.push(t);
    return true;
  };
  /** Give a slot back, for a request that failed before it used anything. */
  allow.refund = (who: string) => {
    const mine = perClient.get(who) ?? [];
    mine.pop();
    today.pop();
    perClient.set(who, mine);
  };
  return allow;
}
