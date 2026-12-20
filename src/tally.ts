// Treasury state, derived only from what the treasury wallet received (decrypted with its own
// viewing key) and the chain tip: ballots per budget, the active budget, pauses and objections.
// One message per member per subject: the first valid one (lowest block height, then txid, then
// output index) counts; later ones are reported as duplicates. Unconfirmed memos never count.
//
// Pause (freeze) rules, so one member can stop a bad payment but cannot hold the club hostage:
//   - any single member may pause all payments; the pause ends by itself after cfg.pause.blocks blocks
//   - a quorum of CONFIRM memos makes it indefinite; a quorum of LIFT memos ends it early
//   - each member gets one pause per budget period (a second one is "rate_limited")

import type { ReceivedOutput } from "../vendor/shield-zcash/src/wallet.js";
import { parseSignedMemo, verifySignedMemo, type Kind } from "./ballot.js";
import { budgetHash as hashOf, type Budget, type TreasuryConfig } from "./budget.js";

export type MemoStatus = "counted" | "bad_signature" | "unknown_member" | "unknown_subject" | "duplicate" | "unconfirmed" | "rate_limited" | "already_paused" | "pause_over";

export interface MemoRecord {
  txid: string;
  height: number | null;
  kind: Kind;
  subject: string;
  memberId: string;
  status: MemoStatus;
}

export interface BudgetTally {
  budgetHash: string;
  id: string;
  version: number;
  yes: number;
  no: number;
  approved: boolean;
  /** txids of the counted YES ballots (the evidence carried into the policy). */
  approvedBy: string[];
  /** Height at which the quorum + threshold was first reached. */
  approvedAt?: number;
  voters: Record<string, "yes" | "no">;
}

export interface Pause {
  txid: string;
  memberId: string;
  reason: string;
  height: number;
  /** Block height at which an unconfirmed pause ends by itself. */
  expiresAt: number;
  confirms: string[];
  lifts: string[];
  confirmed: boolean;
  lifted: boolean;
}

export interface TreasuryState {
  /** Chain tip height when the state was derived. */
  tip: number;
  budgets: BudgetTally[];
  /** Approved budget with the highest version (a newer approved version supersedes older ones). */
  active?: string;
  /** The pause in force at `tip`, if any. */
  paused?: Pause;
  pauses: Pause[];
  /** invoice hash (full) -> signed objections from members. */
  objections: Record<string, { memberId: string; txid: string; height: number }[]>;
  records: MemoRecord[];
}

export const pauseActiveAt = (p: Pause, h: number) => !p.lifted && (p.confirmed || h < p.expiresAt);

export function deriveState(cfg: TreasuryConfig, budgets: Budget[], received: ReceivedOutput[], invoiceHashes: string[], tip: number): TreasuryState {
  const members = new Map(cfg.members.map((m) => [m.id, m]));
  const st: TreasuryState = {
    tip,
    // A budget written for another treasury is never votable here.
    budgets: budgets.filter((b) => b.treasury === cfg.id).map((b) => ({ budgetHash: hashOf(b), id: b.id, version: b.version ?? 1, yes: 0, no: 0, approved: false, approvedBy: [], voters: {} })),
    pauses: [],
    objections: {},
    records: [],
  };
  const ordered = [...received].sort((a, b) => (a.minedHeight ?? Infinity) - (b.minedHeight ?? Infinity) || a.txid.localeCompare(b.txid) || (a.index ?? 0) - (b.index ?? 0));
  const seen = new Set<string>();
  const pausedBy = new Set<string>();
  for (const o of ordered) {
    const s = parseSignedMemo(o.memo);
    if (!s) continue;
    const rec: MemoRecord = { txid: o.txid, height: o.minedHeight, kind: s.kind, subject: s.subject, memberId: s.memberId, status: "counted" };
    st.records.push(rec);
    let full: string | undefined;
    let tally: BudgetTally | undefined;
    let pause: Pause | undefined;
    if (s.kind === "yes" || s.kind === "no") {
      tally = st.budgets.find((t) => t.budgetHash.startsWith(s.subject));
      full = tally?.budgetHash;
    } else if (s.kind === "freeze") full = s.subject;
    else if (s.kind === "confirm" || s.kind === "lift") {
      pause = st.pauses.find((p) => p.txid.startsWith(s.subject));
      full = pause?.txid;
    } else if (s.kind === "object") full = invoiceHashes.find((h) => h.startsWith(s.subject));
    if (!members.has(s.memberId)) rec.status = "unknown_member";
    else if (!full) rec.status = "unknown_subject";
    else if (!verifySignedMemo(s, members.get(s.memberId), cfg.id, full)) rec.status = "bad_signature";
    else if (o.minedHeight === null) rec.status = "unconfirmed";
    else {
      const key = `${s.kind === "no" ? "yes" : s.kind}|${full}|${s.memberId}`;
      if (s.kind !== "freeze" && seen.has(key)) rec.status = "duplicate";
      seen.add(key);
    }
    if (rec.status !== "counted") continue;
    const h = o.minedHeight!;
    if (tally) {
      tally.voters[s.memberId] = s.kind as "yes" | "no";
      if (s.kind === "yes") {
        tally.yes++;
        tally.approvedBy.push(o.txid);
      } else tally.no++;
      // Quorum of valid ballots, at least yesThreshold YES, and YES must outnumber NO (a minority can never approve).
      if (!tally.approved && tally.yes + tally.no >= cfg.quorum && tally.yes >= cfg.yesThreshold && tally.yes > tally.no) {
        tally.approved = true;
        tally.approvedAt = h;
      }
    } else if (s.kind === "freeze") {
      if (pausedBy.has(s.memberId)) rec.status = "rate_limited";
      else if (st.pauses.some((p) => pauseActiveAt(p, h))) rec.status = "already_paused";
      else {
        pausedBy.add(s.memberId);
        st.pauses.push({ txid: o.txid, memberId: s.memberId, reason: s.subject, height: h, expiresAt: h + cfg.pause.blocks, confirms: [], lifts: [], confirmed: false, lifted: false });
      }
    } else if (pause) {
      if (!pauseActiveAt(pause, h)) rec.status = "pause_over";
      else if (s.kind === "confirm") {
        pause.confirms.push(s.memberId);
        if (pause.confirms.length >= cfg.quorum) pause.confirmed = true;
      } else {
        pause.lifts.push(s.memberId);
        if (pause.lifts.length >= cfg.quorum) pause.lifted = true;
      }
    } else if (s.kind === "object") {
      (st.objections[full!] ??= []).push({ memberId: s.memberId, txid: o.txid, height: h });
    }
  }
  st.paused = st.pauses.find((p) => pauseActiveAt(p, tip));
  const approved = st.budgets.filter((t) => t.approved).sort((a, b) => b.version - a.version || (b.approvedAt ?? 0) - (a.approvedAt ?? 0));
  st.active = approved[0]?.budgetHash;
  return st;
}
