# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: **a swapped key is caught before anything is sealed to it.**

If someone takes over an account and registers their own encryption key, whatever is sealed to that address next is theirs to read. KagamiPQ records every key change in a signed, append-only log, anchors that log on chain, and gives senders a `safeSeal` that refuses a changed key. **It detects and blocks. It does not prevent the account takeover.**

For teams sharing secrets over QoreSeal, and any app that seals to QoreChain addresses.

**Live demo: https://kagami.ajkadri.dev/demo** · [site](https://kagami.ajkadri.dev) · no wallet · synthetic people and secrets · QoreChain testnet · [Get your own test identity](https://kagami.ajkadri.dev/seal)
**[Demo video](https://youtu.be/DFXtEmHl7lI)**

## Category requirements (Encrypted Apps)

| Requirement | How it is met | Evidence |
|---|---|---|
| ML-KEM-1024 encryption | QoreSeal (ML-KEM-1024 + X25519), reached through `safeSeal` | [`safeSeal`](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/packages/kagami-pq/src/safe-seal.ts#L241), where it [calls QoreSeal's `seal`](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/packages/kagami-pq/src/safe-seal.ts#L271) |
| Registered recipient keys | The demo personas register with `MsgRegisterKEMKey` | [A registration tx](https://explore.qore.network/tx/775BC106E631212EF77D9F8D58DDC87F8BFB0379314592A92454BB7F1C1F84F3?network=testnet); the [log's indexer](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/services/log/src/indexer.ts) records every registration from where its history starts |
| ML-DSA key binding | Signed recipient cards, verified against the keys on chain; tree heads signed with ML-DSA-87 | Card checks [in the log](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/services/log/src/cards.ts#L9) and [again by the sender](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/packages/kagami-pq/src/safe-seal.ts#L181); [tree head signing](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/packages/kagami-pq/src/sth.ts#L29); the [live signed head](https://kagami.ajkadri.dev/log/v1/sth) |
| Client-side encryption and decryption | Sealing and opening happen in the browser; no secret value leaves it | [Sealing](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/apps/web/src/vault.ts#L77) and [opening](https://github.com/AjKadri/kagami-pq/blob/cc65857c8457a59bf9ec77e79ceb32c7964f0c5c/apps/web/src/vault.ts#L131) in the vault |

## Check it in two minutes

1. **Attack it.** Open the [demo](https://kagami.ajkadri.dev/demo) and follow the steps: **Check the keys**, then **Swap Bea's key** (a real testnet transaction, timed on screen) and **Seal to Bea**, which refuses.

   The demo runs on shared testnet state. If it was left mid-run, step 1 restores it automatically.

   Then [seal a note to any address](https://kagami.ajkadri.dev/seal): your browser checks the log and seals only to a key the log can vouch for. Most addresses are refused, which is the protection working.
2. **See what was at stake.** In [free play](https://kagami.ajkadri.dev/demo?free), tap **Swap Cole's key**, then **Compare without the log**. Sealing by address alone sends the new secret to the thief's key.
3. **Check an attack on chain and in the log.** [This swap](https://explore.qore.network/tx/9546C112C5D0888DA6C09FA3B84BC5C5477C726B9547CAE9010B156C9F387138?network=testnet) (block 11081544) is entry 1439 in the log's [history for Cole](https://kagami.ajkadri.dev/log/v1/address/qor10r8dwnh9fa56qzke4qrltkcqse9amh6k50k35k).
4. **Check the log cannot be quietly rewritten.** Step 6 of the demo (**Check the anchor**) reads the anchored heads from the contract in your browser and holds the log to them ([one anchor transaction](https://explore.qore.network/tx/0x645412a4f742ec263ccf5477431644a049295f0c7011d65dabc6573e62c01853?network=testnet): 1458 entries, which includes the swap above).

   To check without relying on our server for the anchor, run the R4 check, which reads the contract itself. You need Node 22 or newer and pnpm:

   ```sh
   git clone https://github.com/AjKadri/kagami-pq && cd kagami-pq && pnpm install
   pnpm --filter kagami-anchor check
   ```

   It should end with `R4 PASS`.
5. **Check the speed claim.** A swap or copy is flagged within 4 seconds of submission: 20 of 20 runs, slowest 2.5 s ([every run, with tx hashes](docs/m4-latency.json)).
6. **Get your own test identity.** Open [/seal](https://kagami.ajkadri.dev/seal): no wallet, free test QOR, about a minute. Your browser makes an account, registers its key, seals a note to itself and opens it, then you take over your own account and watch the monitor flag it.

## The two attacks

**Key swap (the main one).** Whoever holds the new key can read what is sealed to it.

**Copied key (secondary).** One account registers another's public key. The copier cannot read anything; secrets sealed to that address become unreadable (QoreSeal hybrid mode) or are misdelivered to the key's real owner (ML-KEM-only mode). That the registry accepts a copied key was noted publicly by [Ava](https://build.qorechain.io/p/ava) ([repository](https://github.com/ramakrishnanhulk20/ava)) before this project: "The chain accepts a copy of someone else's ML-KEM key, so the demo bot refuses a guest whose key a member already publishes." We confirmed it on testnet; it is not our discovery.

## safeSeal

QoreSeal's seal-to-addresses, with checks first:

```ts
import { LogView, restChain, safeSeal } from "kagami-pq";

const { envelope, refused } = await safeSeal({
  chainId: "qorechain-diana", purpose: "chat",
  log: new LogView(LOG_URL), chain: restChain(REST_URL, RPC_URL),
  recipients: [{ address }], plaintext,
});
```

It verifies the whole log against a tree head signed by the pinned log key, compares the log's newest entry with the key on chain, and verifies the recipient card itself. It does not trust the monitor. It refuses when:

| Code | Meaning | Can be overridden |
|---|---|---|
| `hold` | the key changed in the last 5 minutes (senders with no pinned key) | yes |
| `key-not-approved` | the key differs from the one the sender approved; **never released by time** | yes |
| `copied-key` | the key was first registered by another address | yes |
| `unbound` | no valid signed card for the key | no |
| `no-key`, `not-in-log`, `log-stale`, `log-unverified`, `chain-unavailable` | it could not be checked | no |

By default one refusal throws and nothing is sealed (`onRefused: "skip"` seals to the rest). An override names the address, the code and a reason; it is returned in the result and logged to the console.

**Account takeover.** Whoever controls an account can register a new key *and* sign a valid card for it, so the card cannot catch that. A sender with no history of the recipient only has the 5-minute hold and the alert. The team vault closes this: members are pinned to approved fingerprints, and a changed key stays blocked until the admin types the fingerprint the member reads out over another channel.

## Layout

- `apps/web` — the landing page (`/`) and the demo (`/demo`): Dana's team vault, with sealing and opening in the browser
- `services/gateway` — the one public server: built app, services, cached chain reads, `/health`
- `services/relay` — holds the demo accounts and sends the demo transactions (rate limited, kill switch)
- `packages/kagami-pq` — `safeSeal`, log verification, the monitor rules (all browser-safe)
- `services/log` — indexer, append-only log and HTTP API (its only write is a verified recipient card)
- `services/monitor` — follows the verified log, raises alerts, SSE feed
- `contracts` — `KeyLogAnchor` and its Foundry tests
- `services/anchor` — anchors tree heads, and the R4 check anyone can run
- `spikes` — M0 experiments and live acceptance checks against `qorechain-diana`

## Try the demo locally

```sh
pnpm install
pnpm --filter kagami-log start       # each of these four in its own terminal
pnpm --filter kagami-monitor start
pnpm --filter kagami-relay start     # needs the demo accounts in .secrets/ (not in the repo)
pnpm --filter web dev                # http://localhost:5173/demo
```

The demo at `/demo` is a six-step guided story; `/demo?free` has every control at once, including the comparison without the log and Cole's recovery with Dana's approval.

The demo personas' *encryption* keys come from public synthetic seeds (`packages/kagami-pq/src/demo.ts`) so the browser can show who can open what. Their account phrases stay on the server. The vault is stored in your browser; no secret value leaves it.

Screenshots from the 2026-12-01 run: [swap flagged](docs/m3/1-swap-flagged.jpg), [rotation skips Cole and approval is refused](docs/m3/2-rotation-skips-and-approval-refused.jpg).

To serve it as one site: `pnpm --filter web build`, then `pnpm --filter kagami-gateway start` (port 8080) beside the three services. `/health` shows log lag, monitor state and demo account balances. The relay resets the demo after 15 idle minutes; `touch data/relay-disabled` switches it off. All visitors share one chain state.

## Host it

`sh deploy/build.sh` writes `deploy/dist`: one server file (gateway, log, monitor and relay in a single Node 22+ process) and the web app. `deploy/kagami-pq.service` runs it under systemd with a 400 MB memory cap and logs to journald, `deploy/restart.sh` restarts it and waits for `/health.json`, and `deploy/Caddyfile.kagami` is the TLS front. HTTPS is required: the browser's WebCrypto only works in a secure context. Never run two log services with the same signing key.

## Run the log

```sh
pnpm install
pnpm --filter kagami-log start   # backfills from testnet, serves http://127.0.0.1:8787
```

`GET /v1/sth` (ML-DSA-87 signed tree head), `/v1/log-key`, `/v1/entries`, `/v1/address/<qor1…>`, `/v1/proof/inclusion?index&size`, `/v1/proof/consistency?first&second`, `/v1/health`.

```sh
pnpm --filter kagami-pq test     # proofs, RFC 6962 vectors, tampering
pnpm --filter kagami-log test
```

## Run the monitor

```sh
pnpm --filter kagami-monitor start   # needs the log running; serves http://127.0.0.1:8788
```

| Rule | Flags | Effect |
|---|---|---|
| R1 key changed | an address replaces its KEM key | alert, and a hold window (5 minutes, `HOLD_SECONDS`) |
| R2 key copied | a key first registered by another address (see the note on copied keys above) | alert on every later address |
| R3 unbound | no verified recipient card in the log for the current key | alert for new registrations; a status for older ones |

`GET /v1/feed?address=` (SSE), `/v1/alerts?address=`, `/v1/status/<qor1…>`, `/v1/health`. The monitor acts only on entries that hash to a tree head signed by the pinned log key.

## Time to alert

A key swap or a copied key was flagged within 4 seconds of submitting the transaction. Measured 2026-12-01 from the server that hosts the demo, through its public HTTPS address: 20 scripted attacks on testnet, all flagged, the slowest 2.5 s after submission ([raw results with tx hashes](docs/m4-latency.json)).

| Attack | Runs | From submitting the tx (min / median / max) | From the block's timestamp |
|---|---|---|---|
| Key swap (R1) | 10 | 1.3 / 1.9 / 2.5 s | 1.8 / 1.9 / 2.1 s |
| Copied key (R2) | 10 | 1.2 / 1.9 / 2.5 s | 1.7 / 1.9 / 2.1 s |

An earlier run with the log, monitor and sender on one laptop had a slowest case of 3.6 s ([results](docs/m2-latency.json)).

## On-chain anchor and the R4 check

`contracts/src/KeyLogAnchor.sol` on QoreChain testnet EVM: [`0x34cff0d3356fd31feb50e69b45d5de5b9fbd4428`](https://explore.qore.network/address/0x34cff0d3356fd31feb50e69b45d5de5b9fbd4428?network=testnet) (deploy [`0x45bf6e8290…`](https://explore.qore.network/tx/0x45bf6e829094b9a549d37aaec66e056a4b75768fe40fab84bac5072e09e58aca?network=testnet), receipt success). It stores the log's tree heads (size, root, hash of the log's signature). Only the operator can write, sizes only grow, and nothing written can be changed.

Anyone can hold the live log to it, with no keys and no wallet:

```sh
pnpm install
pnpm --filter kagami-anchor check
```

The check takes the anchors from the chain and the entries from the log, then confirms that the entries give every anchored root, that the log's consistency proofs to its current head verify, and that the log still serves the exact signed heads that were anchored. It ends with `R4 PASS` or `R4 FAIL` (exit code 1).

| Tree size | Root | Block | Anchor tx | EVM receipt |
|---|---|---|---|---|
| 1450 | `909f5a9dc2ec4155…` | 11081692 | [`0xf2aee50cc7…`](https://explore.qore.network/tx/0xf2aee50cc74a12bd2e6d718f0bc9eb55f8708f12834bc065c406910c096e0f4f?network=testnet) | success |
| 1454 | `be31d2a0204400a0…` | 11081715 | [`0x51774589e2…`](https://explore.qore.network/tx/0x51774589e2fe7561a749f123a2c8c0d76f6e05c4b00d2ae4c7b9a346a856b1d7?network=testnet) | success |
| 1458 | `ecbaa9df8f074b17…` | 11082847 | [`0x645412a4f7…`](https://explore.qore.network/tx/0x645412a4f742ec263ccf5477431644a049295f0c7011d65dabc6573e62c01853?network=testnet) | success |

A scheduled job anchors once a day (and once after the 2026-12-02 18:00 UTC freeze). The site shows the latest anchor, and `/health` says if the last run failed. The table lists the first three; the contract holds all of them.

The receipt column comes from the EVM receipt, which is what to trust: the explorer may show a reverted EVM call as successful.

Each anchor is sent through an EVM authorisation window opened with a post-quantum (ML-DSA-87) signature, for one transaction, with the anchor contract as the only allowed target. The contract's deployment used an unscoped one-transaction window, because creating a contract has no target.

```sh
forge test --root contracts     # 11 tests, no libraries needed
```

## Limitations

**What it cannot do**

- It detects a swapped key; it does not prevent an account takeover.
- It cannot protect anything sealed before the swap, or take back what a removed member has already read.
- Someone who controls an account can also sign a valid recipient card for their new key, so a card does not stop that attack. A sender with no pinned key has only the 5-minute hold and the alert, and will seal to the new key once the hold ends.
- "First registrant" is how a copied key's owner is picked. The chain does not prove who holds a private key.

**Trust in the log**

- There is one log operator. Consistency proofs and the on-chain anchors let anyone detect a rewrite of anchored history; they do not stop an operator showing different people different logs for entries not yet anchored.
- Anchoring is daily, so newer entries are covered only by the log's signature until the next one.
- The anchor contract only enforces who writes and that the tree grows. Signatures and consistency are checked off chain, by R4.
- The anchor transaction is signed with classical ECDSA inside a window opened with a post-quantum signature: bounded, not quantum-safe.
- History starts at whatever the public node still held when the log first backfilled.
- A proof shows an entry is in the log, not that it is the newest. Clients must also compare with the key on chain, as `safeSeal` does.

**This is a demo**

- Testnet only. All visitors share one chain state; it resets after 15 idle minutes.
- The demo personas' encryption keys come from public synthetic seeds, on purpose.
- `safeSeal` downloads and verifies the whole log, so its cost grows with the log.
- The server relies on QoreChain's public testnet endpoints.
- `kagami-pq` is not published to npm.

## Credits

- **QoreSeal** ([`@qorechain/qoreseal`](https://github.com/qorechain/qoreseal)) does all sealing and opening; recipient cards are its cards. `safeSeal` only adds checks before it.
- **QoreChain SDK** ([`@qorechain/sdk`, `@qorechain/evm`, `@qorechain/pqc`](https://github.com/qorechain/qorechain-sdk)) for transactions, EVM authorisation windows and ML-DSA.
- **QoreChain template and example code:** `apps/web` was scaffolded with `create-qorechain-dapp` (`fullstack-web` template), and `spikes/s5-window.ts` follows the window flow in its `foundry` template (`scripts/window.ts`). No code from the workshop demos is copied.
- **Ava** ([project](https://build.qorechain.io/p/ava)) for first noting publicly that copied keys are accepted.
- The log design follows Certificate Transparency (RFC 6962).
- Built with an AI coding agent: see [AI_USAGE.md](AI_USAGE.md).

## Licence

Apache-2.0, see `LICENSE`.
