/** S3: does the chain accept a copy of someone else's KEM public key? */
import { deriveSealKeys } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/sdk";
import { REST } from "./lib/chain.js";
import { persona, registeredKeySha3, registerKem, sha3 } from "./lib/kem.js";

const bea = await persona("bea");
const own = deriveSealKeys({ mnemonic: bea.mnemonic, index: 0 }).mlkemPublicKey;
const first = await registerKem(bea, own);
console.log({ step: "bea registers", ...first });

// Mallory copies what is public: Bea's key as the chain reports it.
const stolen = (await fetchKemKey({ rest: REST, address: bea.native.address })).key!.publicKey;
const mallory = await persona("mallory");
try {
  const copy = await registerKem(mallory, stolen);
  console.log({ step: "mallory registers Bea's key", ...copy });
  const [b, m] = [await registeredKeySha3(bea.native.address), await registeredKeySha3(mallory.native.address)];
  console.log({ beaKeySha3: b, malloryKeySha3: m, expected: sha3(own) });
  console.log(copy.code === 0 && b === m ? "S3: chain ACCEPTS a copied KEM key" : "S3: chain did not accept the copy");
} catch (err) {
  console.log("S3: registration of the copy was refused:", (err as Error).message);
}
