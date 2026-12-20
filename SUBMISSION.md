# Submission: Shield Treasury (Zcash Build Weekend 2026)

- Repository: https://github.com/burnrate-ai/shield-treasury
- Commit for judges (full hash): `0c0754b8281eeed05187aed11bb4ed10f686ee4a`
- Category: **Governance & Coordination**
- Challenge: **Overpay Challenge: Open for Business**
- Members' page (snapshot of the real run): https://shield-treasury.vercel.app
- Recorded testnet run and video: made at commit `c568f1a`; the later commit adds review fixes, tests and the Overpay evidence table (same run data)
- Video: `shield-treasury.mp4` (2:22)
- Team: Kenzhebaev Talap (sole developer)

## Telegram caption

Shield Treasury: a club votes once on a budget, and its AI treasurer cannot spend a zatoshi outside it.

Members vote with ed25519-signed ballots inside shielded memos; the treasury tallies them with its viewing key (a forged ballot is rejected). The approved budget compiles into a Shield policy bound to the same budget_hash. Every payment is checked before the wallet builds it, then the PCZT is read back before signing.

Real Zcash testnet run: 3 invoices paid; over-cap, a "pre-approved" unknown payee and a spend before quorum were DENIED. The vote keeps controlling the money: one member's signed pause stopped the next payment, a quorum lifted it, two objections vetoed a large deposit.

Overpay: the treasurer buys its inference through Overpay (Llama 3.3 70B, 15 orders, ~$0.0003 per invoice), incl. 2 of the 3 paid invoices; the first batch hit an Overpay outage and used a logged fallback.

Category: Governance & Coordination · Challenge: Overpay Open for Business
Repo: https://github.com/burnrate-ai/shield-treasury
Members' page: https://shield-treasury.vercel.app
