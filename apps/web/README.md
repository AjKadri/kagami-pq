# KagamiPQ demo

Dana's team vault: values are sealed and opened in the browser with `safeSeal`. All data is synthetic.

Scaffolded with QoreChain's `create-qorechain-dapp` (`fullstack-web` template).

The page calls only its own origin; the dev and preview servers forward `/lcd`, `/rpc`, `/log`, `/monitor` and `/relay` (see `vite.config.ts` and `.env.example`). Run instructions are in the repository README.
