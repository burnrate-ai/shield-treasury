# Submission: Shield Treasury (Zcash Build Weekend 2026)

- Repository: https://github.com/burnrate-ai/shield-treasury
- Commit for judges (full hash): `b353d145e3c6449023a301ad50ef1689c980e68d`
- Category: **Governance & Coordination**
- Challenge: **Overpay Challenge: Open for Business**
- Member app (vote, pause, object, propose; dashboard is a snapshot of the real run): https://shield-treasury.vercel.app · audit report: https://shield-treasury.vercel.app/audit.html
- Recorded testnet run and video: made at commit `c568f1a`; the later commit adds review fixes, tests and the Overpay evidence table (same run data)
- Video: `shield-treasury.mp4` (2:22)
- Team: Kenzhebaev Talap (sole developer)

## Telegram caption

Shield Treasury: a club votes once on a budget, and its AI treasurer cannot spend a zatoshi outside it.

Members vote with ed25519-signed ballots in shielded memos; the treasury tallies them with its viewing key (forged ballot rejected). The approved budget compiles into a Shield policy bound to the same budget_hash. Each payment is checked before the wallet builds it; the PCZT is read back before signing.

Real Zcash testnet run: 3 invoices paid; over-cap, a "pre-approved" unknown payee and a spend before quorum DENIED. The vote keeps control: one member's signed pause stopped a payment, a quorum lifted it, two objections vetoed a large deposit.

Overpay: the treasurer buys inference through Overpay (Llama 3.3 70B, 15 orders, ~$0.0003 per invoice), incl. 2 of 3 paid invoices; the first batch hit an Overpay outage: logged fallback.

Governance & Coordination · Overpay: Open for Business
Repo: https://github.com/burnrate-ai/shield-treasury
Member app: https://shield-treasury.vercel.app
