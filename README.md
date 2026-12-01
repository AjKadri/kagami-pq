# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: a swapped key is caught before anything is sealed to it.

The main threat is a key swap after an account takeover: whoever holds the new key can read what is sealed to it.

A secondary one is a copied key (one account registering another's public key). The copier cannot read anything; secrets sealed to that address become unreadable (QoreSeal hybrid mode) or are misdelivered to the key's real owner (ML-KEM-only mode). That the registry accepts a copied key was noted publicly by Ava before this project. We confirmed it on testnet; it is not our discovery.

Status: setup and testnet spikes done. Nothing here is usable yet. All personas, accounts and secrets are synthetic.

## Layout

- `apps/web` — Vite + React app
- `spikes` — M0 experiments against `qorechain-diana`

## Credits

- `apps/web` was scaffolded with QoreChain's [`create-qorechain-dapp`](https://github.com/qorechain/qorechain-sdk) (`fullstack-web` template).
- `spikes/s5-window.ts` follows the EVM authorisation window flow in that package's `foundry` template (`scripts/window.ts`).
- Encryption and chain access use [`@qorechain/qoreseal`](https://github.com/qorechain/qoreseal) and [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).

## Licence

Apache-2.0, see `LICENSE`.
