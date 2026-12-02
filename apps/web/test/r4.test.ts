import { afterEach, describe, expect, it, vi } from "vitest";
import { LogUnreachable, type CheckableLog } from "kagami-pq";
import { COPY } from "../src/copy.js";
import { runR4, unreachableMessage } from "../src/r4.js";

const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
/** The chain answers: one anchored head. */
function chainAnswers() {
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    const result = method === "eth_call"
      ? params[0].data.startsWith("0x06661abd") ? `0x${word(1)}` : `0x${word(5)}${word(100)}${"ab".repeat(32)}${"cd".repeat(32)}`
      : { timestamp: "0x6000" };
    return { json: async () => ({ result }) };
  });
}
const never = async (): Promise<never> => { throw new Error("not reached"); };
const logWith = (over: Partial<CheckableLog>): CheckableLog => ({ logKey: never, treeHead: never, entries: never, treeHeadAt: never, consistency: never, ...over });

afterEach(() => vi.unstubAllGlobals());

describe("R4 in the browser when the download does not finish", () => {
  it("a timeout shows the connection message, never the mismatch message", async () => {
    chainAnswers();
    const timedOut = logWith({ logKey: async () => { throw new LogUnreachable("The operation was aborted due to timeout"); } });
    const err = await runR4(timedOut).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(LogUnreachable);
    expect(unreachableMessage(err)).toBe("Couldn't download the log in time; your connection may be slow. Nothing failed.");
    expect(unreachableMessage(err)).not.toBe(COPY.anchor.fail);
  });

  it("a log that answers with the wrong key is a real failure, reported as one", async () => {
    chainAnswers();
    const report = await runR4(logWith({ logKey: async () => new Uint8Array(2592) })).then((r) => r.report);
    expect(report.ok).toBe(false);
    expect(report.unreachable).toBe(false);
  });

  it("other errors are not dressed up as connection problems", () => {
    expect(unreachableMessage(new Error("boom"))).toBeNull();
  });
});
