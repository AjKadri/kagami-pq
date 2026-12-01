/** Give Cole a clean KEM key (the persona the demo attacks). */
import { deriveSealKeys } from "@qorechain/qoreseal";
import { persona, registerKem } from "./lib/kem.js";

const cole = await persona("cole");
console.log(await registerKem(cole, deriveSealKeys({ mnemonic: cole.mnemonic, index: 0 }).mlkemPublicKey));
