import { describe, expect, it } from "vitest";
import { progressLine } from "../src/progress.js";

describe("the waiting line", () => {
  it("shows while the step is waiting", () => {
    expect(progressLine("Sent. Waiting for the monitor…", false)).toBe("Sent. Waiting for the monitor…");
  });
  it("is hidden once a result (flagged, already or silent) shows, even if a late progress report arrives", () => {
    expect(progressLine("Sent. Waiting for the monitor…", true)).toBe("");
  });
});
