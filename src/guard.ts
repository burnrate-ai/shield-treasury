// The treasurer's only path to the treasury wallet: Shield (vendored from shield-zcash) with the
// approved budget compiled into its policy, plus the treasury rules Shield does not know about.
// They are re-read from the chain-derived treasury state on EVERY decision, before the wallet is
// asked to build anything:
//   treasury_paused     - one member's signed FREEZE memo pauses every payment (auto-expires unless a quorum confirms)
//   no_approved_budget  - nothing is spendable until the members' ballots reach quorum
//   superseded_budget   - a newer approved budget version replaced the one this policy was compiled from
//   budget_expired      - nothing is spendable after the budget's validUntil
//   over_line_total     - a budget line's cumulative total (across payments) is a hard cap
//   pending_objection_window - a large payment waits M blocks in the members' queue before it may go
//   vetoed_by_members   - k members sent signed OBJECT memos naming the invoice hash inside the window
//   invoice_already_paid - an invoice hash is paid at most once per budget
// A queue entry is bound to the payee and the amount the members saw: a different payee or amount
// under the same invoice hash starts a new window, and an entry is used up by the payment it allowed.
// Then Shield's own checks (allowlist = budget payees, per-payment and total caps, memo leaks,
// ZIP 321 parsing) and, for an allowed payment, the PCZT read-back before signing.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Shield, type ShieldOptions } from "../vendor/shield-zcash/src/shield.js";
import { record, type Decision, type Proposal, type Reason, type PolicyConfig } from "../vendor/shield-zcash/src/policy.js";
import { appendLog, loadState, saveState } from "../vendor/shield-zcash/src/store.js";
import { parseAmount, formatZec } from "../vendor/shield-zcash/src/zip321.js";
import type { CompiledBudget, TreasuryConfig } from "./budget.js";
import type { TreasuryState } from "./tally.js";

/** Policy used while no budget is approved: no payee is allowlisted, so even Shield alone denies. */
const NOTHING: PolicyConfig = {
  network: "test",
  allowlist: [],
  limits: { perPayment: "0.00000001", perSession: "0.00000001", maxRecipientsPerRequest: 1, maxPaymentsPerWindow: 1, windowSeconds: 60 },
  trustedOrigins: ["agent"],
};

export type TreasuryReasonCode = "treasury_paused" | "no_approved_budget" | "superseded_budget" | "budget_expired" | "over_line_total" | "pending_objection_window" | "vetoed_by_members" | "missing_invoice" | "invoice_already_paid";

export class TreasuryGuard extends Shield {
  /** Hash of the invoice the treasurer is working on (set by the host, never by the model). */
  currentInvoice?: string;

  constructor(
    readonly budget: CompiledBudget | undefined,
    readonly cfg: TreasuryConfig,
    readonly state: () => TreasuryState,
    opts: Omit<ShieldOptions, "policy" | "sessionId">,
  ) {
    super({ ...opts, policy: budget?.policy ?? NOTHING, sessionId: budget ? budget.budgetHash.slice(0, 16) : "no-budget" });
  }

  get linesPath() {
    return join(this.dataDir, `lines-${this.sessionId}.json`);
  }
  lineSpent(): Record<string, string> {
    return existsSync(this.linesPath) ? JSON.parse(readFileSync(this.linesPath, "utf8")) : {};
  }
  get pendingPath() {
    return join(this.dataDir, `pending-${this.sessionId}.json`);
  }
  /** Large payments waiting out their objection window: invoice hash -> queue entry. */
  pending(): Record<string, { start: number; amountZat: string; payee: string }> {
    return existsSync(this.pendingPath) ? JSON.parse(readFileSync(this.pendingPath, "utf8")) : {};
  }
  private savePending(q: Record<string, { start: number; amountZat: string; payee: string }>) {
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.pendingPath, JSON.stringify(q, null, 2));
  }
  get paidPath() {
    return join(this.dataDir, `paid-${this.sessionId}.json`);
  }
  /** Invoice hashes already paid under this budget. */
  paid(): string[] {
    return existsSync(this.paidPath) ? JSON.parse(readFileSync(this.paidPath, "utf8")) : [];
  }
  /** Signed objections to an invoice that landed inside its window (a window not opened yet counts from the tip). */
  private vetoesFor(st: TreasuryState, inv: string) {
    const start = this.pending()[inv]?.start ?? st.tip;
    const end = start + (this.cfg.objection?.windowBlocks ?? 0);
    return (st.objections[inv] ?? []).filter((o) => o.height <= end);
  }
  private vetoReason(objections: { memberId: string; txid: string }[]): Reason {
    return { code: "vetoed_by_members", message: `${objections.length} members objected to invoice ${(this.currentInvoice ?? "").slice(0, 16)} inside its window: ${objections.map((o) => `${o.memberId} (tx ${o.txid})`).join(", ")}` } as unknown as Reason;
  }
  private clock() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private deny(proposal: Proposal, base: Partial<Decision>, reasons: Reason[]): Decision {
    const d: Decision = { allow: false, reasons, payments: base.payments ?? [], totalZat: base.totalZat ?? "0", requestHash: base.requestHash };
    appendLog(this.logPath, {
      event: "decision",
      origin: typeof proposal?.origin === "string" ? proposal.origin : undefined,
      reason: typeof proposal?.reason === "string" ? proposal.reason.slice(0, 200) : undefined,
      allow: false,
      codes: reasons.map((r) => r.code),
      messages: reasons.map((r) => r.message),
      payments: d.payments,
      totalZat: d.totalZat,
      requestHash: d.requestHash,
    });
    return d;
  }

  override check(proposal: Proposal, { commit = true } = {}): Decision {
    const R = (code: TreasuryReasonCode, message: string) => ({ code, message }) as unknown as Reason;
    const st = this.state();
    const p = st.paused;
    if (p)
      return this.deny(proposal, {}, [
        R("treasury_paused", `member ${p.memberId} paused the treasury (reason "${p.reason}", memo tx ${p.txid}); ${p.confirmed ? `confirmed by quorum, until ${this.cfg.quorum} members lift it` : `ends by itself at block ${p.expiresAt} unless ${this.cfg.quorum} members confirm it`}`),
      ]);
    if (!this.budget || !st.active) return this.deny(proposal, {}, [R("no_approved_budget", "no budget has reached quorum: the treasury cannot pay anyone yet")]);
    if (st.active !== this.budget.budgetHash)
      return this.deny(proposal, {}, [R("superseded_budget", `this policy was compiled from budget ${this.budget.budgetHash.slice(0, 16)}, but the members approved ${st.active.slice(0, 16)} since; recompile`)]);
    if (this.clock() > Date.parse(this.budget.validUntil)) return this.deny(proposal, {}, [R("budget_expired", `the approved budget expired at ${this.budget.validUntil}`)]);
    if (this.currentInvoice && this.paid().includes(this.currentInvoice))
      return this.deny(proposal, {}, [R("invoice_already_paid", `invoice ${this.currentInvoice.slice(0, 16)} was already paid under this budget`)]);
    const d = super.check(proposal, { commit: false });
    const ob0 = this.cfg.objection;
    const vetoes = ob0 && this.currentInvoice && BigInt(d.totalZat || "0") >= parseAmount(ob0.atLeast) ? this.vetoesFor(st, this.currentInvoice) : [];
    if (ob0 && vetoes.length >= ob0.vetoes) return this.deny(proposal, d, [this.vetoReason(vetoes), ...d.reasons.filter((r) => (r.code as string) !== "vetoed_by_members")]);
    if (!d.allow) return d;
    // Cumulative per-line caps.
    const spent = this.lineSpent();
    const add: Record<string, bigint> = {};
    for (const p of d.payments) {
      const line = (p.recipientName ?? "").split(":")[0];
      add[line] = (add[line] ?? 0n) + parseAmount(p.amount);
    }
    for (const [line, amt] of Object.entries(add)) {
      const cap = this.budget.lineTotals[line]?.totalZat ?? 0n;
      const already = BigInt(spent[line] ?? "0");
      if (already + amt > cap)
        return this.deny(proposal, d, [R("over_line_total", `budget line "${line}": ${formatZec(already)} already spent + ${formatZec(amt)} would exceed its approved total ${formatZec(cap)} ZEC`)]);
    }
    // Objection window for large payments.
    const ob = this.cfg.objection;
    let queueStart: number | undefined;
    if (ob && BigInt(d.totalZat) >= parseAmount(ob.atLeast)) {
      const inv = this.currentInvoice;
      if (!inv) return this.deny(proposal, d, [R("missing_invoice", "a large payment must name the invoice it pays (the host sets it)")]);
      const queue = this.pending();
      const payee = d.payments[0]?.recipientName ?? "?";
      // The window the members watched was for this payee and this amount; anything else starts a new one.
      const entry = queue[inv] && queue[inv].amountZat === d.totalZat && queue[inv].payee === payee ? queue[inv] : undefined;
      const start = entry?.start ?? st.tip;
      const end = start + ob.windowBlocks;
      const objections = this.vetoesFor(st, inv);
      if (!entry) queueStart = st.tip;
      if (st.tip < end) {
        if (commit && queueStart !== undefined) this.savePending({ ...queue, [inv]: { start: queueStart, amountZat: d.totalZat, payee } });
        return this.deny(proposal, d, [
          R("pending_objection_window", `${formatZec(BigInt(d.totalZat))} ZEC is at or above ${ob.atLeast}: queued at block ${start}; members can object until block ${end} (${end - st.tip} blocks left; ${objections.length}/${ob.vetoes} objections so far)`),
        ]);
      }
    }
    if (commit) {
      // Fail-safe like Shield: an allowed payment counts against the budget even if sending fails later.
      saveState(this.statePath, record(loadState(this.statePath, this.sessionId), d, this.clock()));
      for (const [line, amt] of Object.entries(add)) spent[line] = (BigInt(spent[line] ?? "0") + amt).toString();
      mkdirSync(this.dataDir, { recursive: true });
      writeFileSync(this.linesPath, JSON.stringify(spent, null, 2));
      if (this.currentInvoice) {
        writeFileSync(this.paidPath, JSON.stringify([...this.paid(), this.currentInvoice], null, 2));
        const queue = this.pending();
        if (queue[this.currentInvoice]) {
          delete queue[this.currentInvoice];
          this.savePending(queue);
        }
      }
    }
    return d;
  }
}
