# Vendored: Shield for Zcash

Copied unchanged from [burnrate-ai/shield-zcash](https://github.com/burnrate-ai/shield-zcash) at commit
`2f8d5c8b6e0657e85cb8a415f57dfccbc0770a75` (MIT, same author, built earlier during Zcash Build Weekend 2026):
`src/` (policy engine, ZIP 321, address decoding, memo scanner, PCZT verification, devtool wallet driver,
agent loop, Overpay client, viewing-key ledger and PDF report) and `docker/` (the pinned zcash-devtool image).

Copied rather than installed as a git dependency because that package ships TypeScript sources without a
build step for git installs. Nothing here was modified; all Shield Treasury code is in `/src`, `/demo`, `/web`.
