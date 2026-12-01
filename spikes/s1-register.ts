/** S1: register and then replace a KEM key from Node; confirm type URL and REST lookup. */
import { deriveSealKeys } from "@qorechain/qoreseal";
import { getJson, REST } from "./lib/chain.js";
import { persona, registeredKeySha3, registerKem, sha3 } from "./lib/kem.js";

const dana = await persona("dana");
for (const index of [0, 1]) {
  const { mlkemPublicKey } = deriveSealKeys({ mnemonic: dana.mnemonic, index });
  const r = await registerKem(dana, mlkemPublicKey);
  const rest = await registeredKeySha3(dana.native.address);
  console.log({ step: index === 0 ? "register" : "replace", ...r, expectedKeySha3: sha3(mlkemPublicKey), restKeySha3: rest });
  if (r.code !== 0 || rest !== sha3(mlkemPublicKey)) throw new Error("S1 FAIL");
}
const raw = await getJson(`${REST}/qorechain/pqc/v1/kem/${dana.native.address}`);
console.log("REST response fields:", JSON.stringify(raw, (k, v) => (typeof v === "string" && v.length > 80 ? `${v.slice(0, 40)}…(${v.length})` : v)));
console.log("S1 PASS");
