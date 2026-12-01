/** Plain words for what the SDK and the monitor report in codes and addresses. */
import { DEMO_PERSONAS } from "kagami-pq/demo";

const CODES: Record<string, string> = {
  hold: "key changed", "key-not-approved": "key changed, needs approval", "copied-key": "copied key",
  unbound: "no signed card", "not-in-log": "log catching up", "log-stale": "log lagging",
  "log-unverified": "log not verified", "chain-unavailable": "chain unreachable", "no-key": "no key",
};
export const plainCode = (code: string) => CODES[code] ?? code;

/** Put the persona's name in front of any of their addresses, whole or shortened. */
export function named(text: string): string {
  let out = text;
  for (const { name, address } of Object.values(DEMO_PERSONAS)) {
    const short = `${address.slice(0, 10)}…${address.slice(-4)}`;
    out = out.split(address).join(short).split(short).join(`${name} (${short})`);
  }
  return out;
}
