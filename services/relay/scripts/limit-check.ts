// Asks the live faucet for three new addresses from this machine: two should be funded, the third refused.
import { accountFrom, newMnemonic } from "../../../apps/web/src/identity/chain.js";
for (let i = 1; i <= 3; i++) {
  const { address } = await accountFrom(newMnemonic());
  const res = await fetch("https://kagami.ajkadri.dev/relay/v1/faucet", { method: "POST", body: JSON.stringify({ address }) });
  const body = (await res.json()) as any;
  console.log(i, res.status, body.ok ? `funded ${body.uqor} uqor, tx ${body.hash}` : body.error);
}
