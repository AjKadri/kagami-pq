// Builds the publishable package into ./npm: compiled JS and .d.ts, README, LICENSE and a package.json
// that points at dist. The workspace package.json keeps pointing at src, so the demo and services are unaffected.
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const src = JSON.parse(readFileSync("package.json", "utf8"));
rmSync("npm", { recursive: true, force: true });
execFileSync("npx", ["tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
const { name, version, license, dependencies } = src;
const out = {
  name, version, license,
  description: "Seal secrets to QoreChain addresses with key transparency checks: refuses swapped, copied and unbound keys.",
  type: "module",
  main: "./dist/index.js",
  types: "./dist/index.d.ts",
  exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
  files: ["dist", "README.md", "LICENSE"],
  sideEffects: false,
  engines: { node: ">=22" },
  dependencies,
  repository: { type: "git", url: "git+https://github.com/AjKadri/kagami-pq.git", directory: "packages/kagami-pq" },
  homepage: "https://github.com/AjKadri/kagami-pq#readme",
  bugs: "https://github.com/AjKadri/kagami-pq/issues",
  keywords: ["qorechain", "post-quantum", "ml-kem", "key-transparency", "qoreseal"],
};
writeFileSync("npm/package.json", JSON.stringify(out, null, 2) + "\n");
cpSync("README.md", "npm/README.md");
cpSync("../../LICENSE", "npm/LICENSE");
