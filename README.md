# KagamiPQ

A key transparency log for QoreChain's ML-KEM-1024 encryption keys: key changes and copied keys are caught before anything is sealed to them.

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
