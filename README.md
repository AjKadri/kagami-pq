# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: a swapped key is caught before anything is sealed to it.

The main threat is a key swap after an account takeover: whoever holds the new key can read what is sealed to it.

**KagamiPQ detects and blocks. It does not prevent the account takeover itself.**

A secondary one is a copied key (one account registering another's public key). The copier cannot read anything; secrets sealed to that address become unreadable (QoreSeal hybrid mode) or are misdelivered to the key's real owner (ML-KEM-only mode). That the registry accepts a copied key was noted publicly by [Ava](https://build.qorechain.io/p/ava) ([repository](https://github.com/ramakrishnanhulk20/ava)) before this project: "The chain accepts a copy of someone else's ML-KEM key, so the demo bot refuses a guest whose key a member already publishes." We confirmed it on testnet; it is not our discovery.

**Live demo: https://kagami.ajkadri.dev** (no wallet needed; every attack button sends a real testnet transaction, and all visitors share one chain state). All personas, accounts and secrets are synthetic.

## Layout

- `apps/web` — the demo: Dana's team vault, with sealing and opening in the browser
- `services/gateway` — the one public server: built app, services, cached chain reads, `/health`
- `services/relay` — holds the demo accounts and sends the demo transactions (rate limited, kill switch)
- `packages/kagami-pq` — `safeSeal`, log verification, the monitor rules (all browser-safe)
- `services/log` — indexer, append-only log and HTTP API (its only write is a verified recipient card)
- `services/monitor` — follows the verified log, raises alerts, SSE feed
- `contracts` — `KeyLogAnchor` and its Foundry tests
- `services/anchor` — anchors tree heads, and the R4 check anyone can run
- `spikes` — M0 experiments and live acceptance checks against `qorechain-diana`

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

## Try the demo locally

```sh
pnpm install
pnpm --filter kagami-log start       # each of these four in its own terminal
pnpm --filter kagami-monitor start
pnpm --filter kagami-relay start     # needs the demo accounts in .secrets/ (not in the repo)
pnpm --filter web dev                # http://localhost:5173
```

1. Seal both secrets. 2. Swap Cole's key. 3. Rotate `STRIPE_KEY`: Cole is skipped, Ade and Bea can open it, the thief cannot. 4. "Compare: without the log": plain QoreSeal hands the thief a readable secret. 5. Cole recovers, Dana approves the new fingerprint, rotate again.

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

The receipt column comes from the EVM receipt, which is what to trust: the explorer may show a reverted EVM call as successful. The full record is in [docs/anchors.json](docs/anchors.json).

Each anchor is sent through an EVM authorisation window opened with a post-quantum (ML-DSA-87) signature, for one transaction, with the anchor contract as the only allowed target. The contract's deployment used an unscoped one-transaction window, because creating a contract has no target.

What this does not do:

- The EVM transaction itself is signed with classical ECDSA; the window bounds what that key can do, it does not make the transaction quantum-safe.
- The contract does not verify signatures or Merkle consistency. The check above does, off chain.
- Entries newer than the last anchor are covered only by the operator's signature. Anchoring is run by the operator by hand, not on a schedule.

```sh
forge test --root contracts     # 11 tests, no libraries needed
```

## Limits

- One log operator. Consistency proofs let anyone detect a rewrite between two heads they have seen; they do not stop an operator showing different people different logs. The on-chain anchors give everyone the same heads to compare with, for the entries anchored so far.
- History starts at whatever the public node still holds when the log first backfills.
- A proof shows an entry is in the log, not that it is the newest one for an address. Clients must also compare with the key on chain.
- This detects a swapped key; it does not prevent an account takeover. Someone who controls an account can also sign a valid recipient card for their new key, so a card does not stop that attack; the hold window and the alert are what give people time to react. Senders without a pinned key will seal to the new key once the hold ends.
- "First registrant" is how R2 picks the key's owner. The chain does not prove who holds the private key.

## Credits

- Copied-key behaviour: first noted publicly by [Ava](https://build.qorechain.io/p/ava) ([repository](https://github.com/ramakrishnanhulk20/ava)).

- `apps/web` was scaffolded with QoreChain's [`create-qorechain-dapp`](https://github.com/qorechain/qorechain-sdk) (`fullstack-web` template).
- `spikes/s5-window.ts` follows the EVM authorisation window flow in that package's `foundry` template (`scripts/window.ts`).
- Encryption and chain access use [`@qorechain/qoreseal`](https://github.com/qorechain/qoreseal) and [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).

## Licence

Apache-2.0, see `LICENSE`.
