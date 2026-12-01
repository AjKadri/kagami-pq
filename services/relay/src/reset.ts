/** Put every demo persona back to its clean key and card. */
import { runAction } from "./actions.js";
import { testnet } from "./chain.js";

for (const step of await runAction(testnet, "reset")) console.log(step.what, step.tx ? `${step.tx.hash} height ${step.tx.height}` : "");
