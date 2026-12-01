/** The log's own ML-DSA-87 signing key: separate from any account key. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mldsa87 } from "@qorechain/pqc";

export function loadLogKey(path: string) {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ seed: randomBytes(32).toString("hex") }), { mode: 0o600, flag: "wx" });
    console.log(`created a new log signing key at ${path}`);
  }
  const { seed } = JSON.parse(readFileSync(path, "utf8"));
  return mldsa87.keygen(Buffer.from(seed, "hex"));
}
