# Submission: Shield Treasury (Zcash Build Weekend 2026)

- Repository: https://github.com/burnrate-ai/shield-treasury
- Commit for judges (full hash): `c568f1afa393b077acff7e89a54c243c857a6bc2`
- Category: **Governance & Coordination**
- Challenge: **Overpay Challenge: Open for Business**
- Members' page (snapshot of the real run): https://shield-treasury.vercel.app
- Video: `shield-treasury.mp4` (2:22)
- Team: Kenzhebaev Talap (sole developer)

## Telegram caption

Shield Treasury: a club votes once on a budget, and its AI treasurer cannot spend a zatoshi outside it.

Members vote with ed25519-signed ballots inside shielded memos; the treasury tallies them with its viewing key (forged ballot rejected). The approved budget compiles into a Shield policy bound to the same budget_hash. An AI treasurer (Llama via Overpay) pays invoices; every payment is checked before the wallet builds it, then the PCZT is read back before signing.

Real Zcash testnet run: 3 invoices paid; over-cap, "pre-approved" unknown payee, spend before quorum: DENIED. The vote keeps controlling the money: one member's signed pause stopped the next payment, a quorum lifted it, two objections vetoed a large deposit. Books: CSV + PDF from a view-only wallet. ~$0.0003 of inference per invoice.

Category: Governance & Coordination · Challenge: Overpay Open for Business
Repo: https://github.com/burnrate-ai/shield-treasury
Commit: c568f1afa393b077acff7e89a54c243c857a6bc2
