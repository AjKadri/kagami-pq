# kagami-pq

Seal secrets to QoreChain addresses without trusting the key you are handed. `safeSeal` wraps QoreSeal's seal-to-addresses with the checks a key transparency log makes possible: it refuses a recipient whose key was swapped, copied from another account, or never tied to the account by a signed card. All checks run where the plaintext is; the log is verified against its signed root and the keys are read from the chain.

Testnet only (`qorechain-diana`). Part of [KagamiPQ](https://github.com/AjKadri/kagami-pq), built for Build Before Q-Day.

## Install

```sh
npm install kagami-pq
```

Node 22 or newer. ESM only.

## Seal a secret

```ts
import { LogView, restChain, safeSeal } from "kagami-pq";

const log = new LogView("https://kagami.ajkadri.dev/log");
const chain = restChain("https://api-testnet.qore.host", "https://rpc-testnet.qore.host");
const result = await safeSeal({ chainId: "qorechain-diana", log, chain, purpose: "my-app", recipients: [{ address: "qor1…" }], plaintext: new TextEncoder().encode("a secret"), onRefused: "skip" });
console.log(result.envelope ? "sealed" : result.refused); // refusals carry a code and a plain reason
```

## safeSeal can refuse: check `result.refused`

Refusing is the point. A call can return no envelope, or an envelope for only some recipients, so always look at `result.refused` before treating the secret as sent. Each entry has the `address`, a `code` and a plain-language `reason`:

| code | meaning |
|---|---|
| `no-key` | the address has no encryption key registered |
| `unbound` | the address has a key, but no signed card in the log ties it to the account (most addresses land here) |
| `copied-key` | the key was first registered by another account |
| `hold` | the key changed moments ago and is in its hold window (5 minutes by default) |
| `key-not-approved` | the key changed and the sender pinned the old one in `policy.approved` |
| `not-in-log` | the key on chain is not yet the latest one the log has for this address |
| `log-stale` | the log is behind the chain (more than 10 blocks or 5 minutes), so it cannot vouch for anything yet |
| `log-unverified` | the log could not be verified against its signed root |
| `chain-unavailable` | the chain could not be read |

`log-stale` and `unbound` are expected in normal use: a stale log usually clears in seconds, so retry, and an unbound address stays refused until its holder publishes a signed card. Nothing is sealed to a key that could not be checked.

With `onRefused: "skip"` (used above) the call seals to the recipients that pass and lists the rest in `result.refused`; `result.envelope` is `null` only when every recipient was refused. Without it, the default `"throw"` seals nothing and throws `SafeSealRefused` if anyone is refused. `result.envelope` is a QoreSeal envelope, openable only by the holder of a recipient's key.

## What it does not do

It detects a swapped key; it does not prevent an account takeover. It cannot protect anything sealed before a swap. There is one log operator; history is anchored daily on chain, and the repo's `kagami-anchor check` verifies it.

## Links

- Source and docs: https://github.com/AjKadri/kagami-pq
- Try it in the browser: https://kagami.ajkadri.dev/seal
- Live demo: https://kagami.ajkadri.dev/demo
- Licence: Apache-2.0
