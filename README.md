# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: a swapped key is caught before anything is sealed to it.

The main threat is a key swap after an account takeover: whoever holds the new key can read what is sealed to it.

A secondary one is a copied key (one account registering another's public key). The copier cannot read anything; secrets sealed to that address become unreadable (QoreSeal hybrid mode) or are misdelivered to the key's real owner (ML-KEM-only mode). That the registry accepts a copied key was noted publicly by Ava before this project. We confirmed it on testnet; it is not our discovery.

Status: the log core works against testnet. The monitor, SDK and web demo are not built yet. All personas, accounts and secrets are synthetic.

## Layout

- `apps/web` — Vite + React app
- `packages/kagami-pq` — Merkle tree, proofs and signed tree head verification (browser-safe)
- `services/log` — indexer, append-only log and read-only HTTP API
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

## Limits

- One log operator. Consistency proofs let anyone detect a rewrite between two heads they have seen; they do not stop an operator showing different people different logs.
- History starts at whatever the public node still holds when the log first backfills.
- A proof shows an entry is in the log, not that it is the newest one for an address. Clients must also compare with the key on chain.
- This detects a swapped key; it does not prevent an account takeover.

## Credits

- `apps/web` was scaffolded with QoreChain's [`create-qorechain-dapp`](https://github.com/qorechain/qorechain-sdk) (`fullstack-web` template).
- `spikes/s5-window.ts` follows the EVM authorisation window flow in that package's `foundry` template (`scripts/window.ts`).
- Encryption and chain access use [`@qorechain/qoreseal`](https://github.com/qorechain/qoreseal) and [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).

## Licence

Apache-2.0, see `LICENSE`.
