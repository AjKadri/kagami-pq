# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: a swapped key is caught before anything is sealed to it.

The main threat is a key swap after an account takeover: whoever holds the new key can read what is sealed to it.

A secondary one is a copied key (one account registering another's public key). The copier cannot read anything; secrets sealed to that address become unreadable (QoreSeal hybrid mode) or are misdelivered to the key's real owner (ML-KEM-only mode). That the registry accepts a copied key was noted publicly by Ava before this project. We confirmed it on testnet; it is not our discovery.

Status: the log and the monitor work against testnet. The safeSeal SDK and the web demo are not built yet. All personas, accounts and secrets are synthetic.

## Layout

- `apps/web` — Vite + React app
- `packages/kagami-pq` — Merkle tree, proofs and signed tree head verification (browser-safe)
- `services/log` — indexer, append-only log and HTTP API (its only write is a verified recipient card)
- `services/monitor` — follows the verified log, raises alerts, SSE feed
- `spikes` — M0 experiments and live acceptance checks against `qorechain-diana`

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

20 scripted attacks on testnet, 2026-12-01, log and monitor on one machine ([raw results with tx hashes](docs/m2-latency.json)). All 20 were flagged.

| Attack | Runs | From submitting the tx (min / median / max) | From the block's timestamp |
|---|---|---|---|
| Key swap (R1) | 10 | 1.9 / 2.6 / 3.6 s | 1.8 / 2.1 / 2.4 s |
| Copied key (R2) | 10 | 1.7 / 2.7 / 3.3 s | 1.7 / 2.2 / 2.6 s |

## Limits

- One log operator. Consistency proofs let anyone detect a rewrite between two heads they have seen; they do not stop an operator showing different people different logs.
- History starts at whatever the public node still holds when the log first backfills.
- A proof shows an entry is in the log, not that it is the newest one for an address. Clients must also compare with the key on chain.
- This detects a swapped key; it does not prevent an account takeover. Someone who controls an account can also sign a valid recipient card for their new key, so a card does not stop that attack; the hold window and the alert are what give people time to react. Secrets sealed after the hold ends go to the new key.
- "First registrant" is how R2 picks the key's owner. The chain does not prove who holds the private key.

## Credits

- `apps/web` was scaffolded with QoreChain's [`create-qorechain-dapp`](https://github.com/qorechain/qorechain-sdk) (`fullstack-web` template).
- `spikes/s5-window.ts` follows the EVM authorisation window flow in that package's `foundry` template (`scripts/window.ts`).
- Encryption and chain access use [`@qorechain/qoreseal`](https://github.com/qorechain/qoreseal) and [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).

## Licence

Apache-2.0, see `LICENSE`.
