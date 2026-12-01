# How AI was used to build KagamiPQ

## Workflow

- **Planning:** a Claude chat (Claude Opus 5.5) helped with research and the build plan, and coordinated the build.
- **Build:** Claude Code with Claude Sonnet 5.5 wrote the code, working milestone by milestone. Each milestone had an acceptance check (tests, live testnet transactions) that had to pass and be shown before moving on.

## Generated work

The code, tests, deployment scripts and docs. The main parts:

- **Log:** indexer, append-only Merkle log, ML-DSA-87 signed tree heads and proofs
- **Monitor:** alerts for changed, copied and unsigned keys
- **SDK:** `safeSeal`, which checks a recipient's key before QoreSeal seals to it
- **Vault app:** the team vault and attack demo
- **Anchor contract:** `KeyLogAnchor` and its daily job
- **R4 checker:** compares the live log with the anchors on chain

## Human contribution

Chose the idea and the name; reviewed the plan; approved moving the headline from the copied-key attack to the key swap after testing; approved every server deployment and every public GitHub issue; phone-tested the live demo on mobile data and directed the UX fixes.

## Mistakes

- Text overlapped on a real phone screen. Found in the phone test and fixed.
- Explorer links opened mainnet instead of testnet. Spotted in review and fixed.
- The copied-key attack was first assumed to let the copier read secrets. A testnet test showed it can't (secrets become unreadable or go to the real owner), so the headline moved to the key swap and the claims were corrected before publishing.
