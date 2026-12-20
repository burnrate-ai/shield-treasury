# Shield Treasury

**VoteZ/Dauys count votes; QOR votes on every spend. Shield Treasury: the group votes once on a budget,
and the AI treasurer physically cannot spend a zatoshi outside it, enforced at signing. And the vote keeps
controlling the money after the vote: any member can pause it, and members can veto a large payment.**

A club shares one shielded Zcash treasury. Members vote on a budget with **signed ballots carried in
shielded memos**; the treasury tallies them with its **viewing key**; the approved budget **compiles into a
Shield policy** (allowlisted payees, per-payment and per-line caps, expiry) bound to the same `budget_hash`
the ballots signed. An **AI treasurer** (LLM via **Overpay** inference) reads invoices and pays them, and every
payment goes through the guard before the wallet builds or signs anything.

- Category: **IV. Governance & Coordination** (Zcash Build Weekend 2026): *Collective Resource Allocation*
  ("student club budgeting … community funding") and *Voting & Proposal Management* ("submit proposals,
  establish voting eligibility, vote … verify results").
- Challenge: **Overpay "Open for Business"**: the treasurer's inference is bought through Overpay inside a
  capped spend session that is itself a budget line; the books show inference cost per invoice next to the
  service fee.
- Network: Zcash **testnet** only. License: MIT.
- Members' page (static snapshot of the real run): SITE_URL

## For judges in 60 seconds

| Judging question | Where to look | Evidence (Zcash testnet, 2026-12-20) |
|---|---|---|
| Can members vote privately on-chain, and is the count verifiable? | [`src/ballot.ts`](src/ballot.ts), [`src/tally.ts`](src/tally.ts) | 3 signed YES ballots + 1 forged ballot (rejected: `bad_signature`) in TXT_VOTES |
| Is the money bound to the vote? | [`src/budget.ts`](src/budget.ts) `compileBudget`: policy carries `budget_hash` + ballot txids | [`examples/run/policy-v1.json`](examples/run/policy-v1.json) |
| Can the AI spend outside the budget? | [`src/guard.ts`](src/guard.ts) + vendored Shield policy and PCZT check | DENY table below, all from the live run |
| Does the vote keep controlling the money? | pause + objection window in `tally.ts` / `guard.ts` | TXT_CONTROL |
| A real payment | approved invoices paid, PCZT read back before signing | TXT_PAID |
| Overpay | [`demo/treasury.ts`](demo/treasury.ts) `pay()`; [`vendor/shield-zcash/src/overpay.ts`](vendor/shield-zcash/src/overpay.ts) | TXT_OVERPAY |
| Books for members | CSV + PDF from a view-only wallet (UFVK) | [`examples/run/books-2026-12-20.pdf`](examples/run/books-2026-12-20.pdf), [`.csv`](examples/run/books-2026-12-20.csv) |
| Reproduce without a wallet | `npm ci && npm test && npm run demo` | replays the recorded chain data through the same guard |

**What the AI treasurer tried in the live run, and what happened:**

DECISIONS_TABLE

## Team

- **Kenzhebaev Talap**: sole developer (design, code, testnet run, video).

## Project Description

Small groups (a student club, a chess club, a hackathon team) keep shared money with one trusted person.
Either that person checks every spend by hand, or the group trusts them blindly. Delegating to an AI agent
makes it worse: an agent that reads vendor invoices can be talked into paying anyone.

Shield Treasury splits the job:

1. **Propose.** A budget is a JSON file: payees (budget lines), per-payment cap, per-line total, total cap,
   expiry, and an AI inference cap. Its canonical SHA-256 is the `budget_hash`.
2. **Vote.** Each member sends a tiny shielded payment to the treasury with a memo
   `st1 yes <budget_hash[0:16]> <member> <ed25519 signature>`. The signature covers the treasury id, the choice,
   the **full** budget hash and the member id. A shielded sender is invisible, so the signature (keys registered
   in [`treasury/treasury.json`](treasury/treasury.json)) is what makes it a member's vote.
3. **Tally.** The treasury decrypts its incoming memos with its own viewing key and counts: one vote per
   member (first valid wins), forged or unknown-member ballots and unconfirmed memos never count. Quorum 3,
   at least 2 yes.
4. **Compile.** The approved budget becomes a Shield policy: allowlist = budget payees with their caps, total
   cap = session cap, only the treasurer host may initiate. The compiled policy carries the `budget_hash` and
   the txids of the ballots that approved it.
5. **Spend.** The AI treasurer reads an invoice and calls `pay_zcash`. The guard decides before the wallet
   builds anything; an allowed payment is built as a PCZT, read back and checked by key against what was
   approved, then signed and broadcast (Shield for Zcash).
6. **Keep control after the vote.**
   - **Pause:** any one member's signed `freeze` memo pauses all payments, but only for 48 blocks unless a
     quorum confirms it; a quorum can also lift it early; one pause per member (so one person cannot hold the
     club hostage).
   - **Objection window:** payments at or above 0.003 ZEC wait 10 blocks in a queue the members can see; two
     signed `object` memos naming the invoice hash cancel it. Small payments go at once.
   - **Amendment:** a newer approved budget version supersedes the old one; a treasurer still running on the
     old policy is denied (`superseded_budget`).
7. **Books.** A view-only wallet built from the treasury's UFVK produces the ledger (CSV + PDF) with the vote
   evidence and the per-invoice inference cost. Members get the viewing key; outsiders see nothing.

**Threat model, plainly.** Ballots are roll-call *inside* the group: anyone holding the treasury's viewing key
(the members) sees who voted how; the public chain sees only shielded transactions. Secret ballots (blind-signed
one-time voting keys) are roadmap, not built. The guard trusts the host that labels the invoice and the
origin; it does not trust the model or the invoice text. Keys of members are local files in this demo.

### Prior work (built earlier this same weekend by the same author)

[Shield for Zcash](https://github.com/burnrate-ai/shield-zcash) (Category VI entry) and its Pay Desk (Overpay
entry): the pre-sign policy engine, ZIP 321 parsing, address decoding, memo-leak scanner, PCZT verification
against a patched zcash-devtool, the agent tool loop, the Overpay inference client, and the viewing-key
ledger/PDF report. They are vendored unchanged in [`vendor/shield-zcash`](vendor/shield-zcash) from commit
`2f8d5c8b6e0657e85cb8a415f57dfccbc0770a75` (MIT).

**New in this project:** signed member memos (votes, pause/confirm/lift, objections) and their parser;
the viewing-key tally with one-vote-per-member, forgery and replay rejection; canonical `budget_hash`; the
budget → Shield policy compiler; the treasury guard (no budget, superseded budget, expiry, per-line totals,
pause with auto-expiry and rate limit, objection window and veto); the treasurer run with per-invoice
Overpay accounting; governance evidence in the books; the members' web page; the offline replay.

## Zcash Integration

- **Shielded memos as a governance channel:** every vote, pause and objection is a real shielded testnet
  transaction to the treasury's unified address; memos are encrypted to the treasury.
- **Viewing keys:** the tally reads only what the treasury's own keys decrypt (`zcash-devtool wallet list-tx`
  after `enhance`); the books come from a separate **view-only** wallet created from the account's UFVK.
- **ZIP 321:** one member wallet can send several signed memos in one multi-payment request; the treasurer's
  payments are re-serialized by Shield to a canonical ZIP 321 request before the wallet sees them.
- **PCZT:** each allowed payment is created as a PCZT, its effects (recipients, amounts, memos, fee, change,
  expiry) are read back with a patched `pczt facts` and compared by key with what was approved, then proved,
  signed and broadcast. Wallet: zcash-devtool (librustzcash), pinned Docker image.

## Installation

Node 22. For the live testnet part: Docker and funded testnet wallets (zcash-devtool) under `.wallet/`.

```bash
git clone https://github.com/burnrate-ai/shield-treasury && cd shield-treasury
npm ci
# live run only: build the pinned wallet image (see vendor/shield-zcash/docker), put wallets in .wallet/,
# and OVERPAY_API_KEY (and optionally ANTHROPIC_API_KEY) in .env
```

## Running the Project

Without a wallet or keys (replays the recorded testnet run through the same code):

```bash
npm run demo                 # tally + every guard decision, from examples/run/received.json
npm run web -- examples/run  # members' page on http://127.0.0.1:8787
```

The live run (testnet, real wallets; this is the exact sequence recorded in `examples/run/transcript-*.txt`):

```bash
npm run treasury -- init                                     # member keys (.members/, gitignored) + treasury.json
npm run treasury -- precheck                                 # treasurer tries to pay before any vote: DENY
npm run treasury -- send customer alice:yes:v1               # members' signed ballots, as shielded memos
npm run treasury -- send shop bob:yes:v1 carol:yes:v1 '!carol:yes:v1'   # '!' = forged by an outsider key
npm run treasury -- state <txids>                            # wait for mining, tally by viewing key
npm run treasury -- pay INV-102 INV-103 INV-104 INV-106 INV-101         # AI treasurer behind the guard
npm run treasury -- send shop bob:object:INV-106 carol:object:INV-106   # veto a queued payment
npm run treasury -- pay INV-102 INV-106                      # after the window: one paid, one vetoed
npm run treasury -- send customer alice:freeze:vendor-invoice-looks-wrong
npm run treasury -- pay INV-105                              # DENY treasury_paused
npm run treasury -- whatif                                   # expiry and superseded-budget decisions
npm run treasury -- report                                   # CSV + PDF from the view-only wallet
npm run web                                                  # members' page from out/run
```

## Testing

```bash
npm test          # 19 tests, no network, no keys
npm run typecheck
npm run demo      # offline replay of the recorded run
```

Covered: memo signing/parsing, malformed memos, forged ballot, replay across budget/treasury/member/choice,
tally with quorum and threshold, double vote, unknown member, unconfirmed memo, canonical budget hash, budget
compiler, and every guard decision: ALLOW, `no_approved_budget`, `budget_expired`, `over_per_payment_limit`,
`over_line_total`, `recipient_not_allowlisted`, `pending_objection_window` then ALLOW after the window,
`vetoed_by_members` (forged objections ignored, objections bound to the invoice hash), `treasury_paused` with
auto-expiry, quorum confirm and lift, per-member rate limit, late confirm ignored, `superseded_budget`.
CI runs all of it plus the offline replay and the web build on every push.

## Project Limitations

LIMITATIONS

## Demo

Video: VIDEO_LINK. Recorded run: [`examples/run`](examples/run) (terminal transcripts with timestamps, the
decrypted memos, the decisions log, the compiled policy, the books).
