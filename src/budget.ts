// A budget proposal, its canonical hash, and the compiler that turns an APPROVED budget into a
// Shield policy. Ballots sign the budget hash, so a vote is bound to these exact payees, caps and
// expiry: change one byte of the budget and every ballot stops counting for it.

import { createHash } from "node:crypto";
import type { PolicyConfig } from "../vendor/shield-zcash/src/policy.js";
import { parseAmount, formatZec } from "../vendor/shield-zcash/src/zip321.js";

export interface BudgetLine {
  /** Short id, e.g. "catering". */
  id: string;
  payee: string;
  /** Testnet unified address of the payee. */
  address: string;
  /** ZEC per single payment. */
  maxPerPayment: string;
  /** ZEC for the whole line over the life of the budget. */
  total: string;
}

export interface Budget {
  /** Treasury this budget belongs to (ballots for another treasury never count here). */
  treasury: string;
  id: string;
  /** 1 for the first budget; an amendment carries a higher version and the hash it supersedes. */
  version?: number;
  supersedes?: string;
  title: string;
  lines: BudgetLine[];
  /** ZEC across all lines. */
  totalCap: string;
  /** ISO 8601 UTC; no payment after this instant. */
  validUntil: string;
  /** Overpay inference the treasurer may spend on this budget, USD cents (a budget line of its own). */
  inferenceCapCents: number;
}

export interface Member {
  id: string;
  name: string;
  /** ed25519 public key, base64url of the 32 raw bytes. */
  publicKey: string;
}

export interface TreasuryConfig {
  id: string;
  name: string;
  network: "test";
  members: Member[];
  /** Minimum number of valid ballots (yes + no). */
  quorum: number;
  /** Minimum number of YES ballots. */
  yesThreshold: number;
  /** A single member's FREEZE pauses all payments for `blocks` blocks unless a quorum confirms it; one freeze per member per budget. */
  pause: { blocks: number };
  /**
   * Payments at or above `atLeast` ZEC wait `windowBlocks` blocks in a public (to members) queue; `vetoes` signed
   * OBJECT memos naming the invoice hash inside the window cancel it. Smaller payments go at once.
   */
  objection?: { atLeast: string; windowBlocks: number; vetoes: number };
}

/** Deterministic JSON: object keys sorted, no whitespace. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export const budgetHash = (b: Budget): string => createHash("sha256").update(`shield-treasury/budget/v1\n${canonicalJson(b)}`).digest("hex");

/** Structural checks: amounts parse, line caps fit under the total, ids unique. Throws on a malformed budget. */
export function validateBudget(b: Budget): void {
  if (!b || typeof b !== "object") throw new Error("budget: missing");
  if (!b.lines?.length) throw new Error("budget: no lines");
  const ids = new Set<string>();
  let sum = 0n;
  for (const l of b.lines) {
    if (ids.has(l.id)) throw new Error(`budget: duplicate line id ${l.id}`);
    ids.add(l.id);
    const per = parseAmount(l.maxPerPayment);
    const tot = parseAmount(l.total);
    if (per <= 0n || tot <= 0n) throw new Error(`budget: line ${l.id} has a zero cap`);
    if (per > tot) throw new Error(`budget: line ${l.id} per-payment cap exceeds its total`);
    sum += tot;
  }
  const cap = parseAmount(b.totalCap);
  if (sum > cap) throw new Error(`budget: lines add up to ${formatZec(sum)} ZEC, more than totalCap ${b.totalCap}`);
  if (Number.isNaN(Date.parse(b.validUntil))) throw new Error("budget: validUntil is not a date");
}

export interface CompiledBudget {
  budgetHash: string;
  /** Ballot txids that approved this budget (evidence carried with the policy). */
  approvedBy: string[];
  validUntil: string;
  lineTotals: Record<string, { address: string; totalZat: bigint }>;
  policy: PolicyConfig;
}

/**
 * Approved budget -> Shield policy. The allowlist is exactly the budget's payees with their
 * per-payment caps; the session cap is the budget total; only the treasurer host may initiate.
 */
export function compileBudget(b: Budget, approvedBy: string[]): CompiledBudget {
  validateBudget(b);
  if (!approvedBy.length) throw new Error("compile: a budget compiles only after it is approved (no ballots given)");
  const maxPer = b.lines.reduce((m, l) => (parseAmount(l.maxPerPayment) > m ? parseAmount(l.maxPerPayment) : m), 0n);
  return {
    budgetHash: budgetHash(b),
    approvedBy,
    validUntil: b.validUntil,
    lineTotals: Object.fromEntries(b.lines.map((l) => [l.id, { address: l.address, totalZat: parseAmount(l.total) }])),
    policy: {
      network: "test",
      allowlist: b.lines.map((l) => ({ name: `${l.id}:${l.payee}`, address: l.address, maxPerPayment: l.maxPerPayment })),
      limits: {
        perPayment: formatZec(maxPer),
        perRequest: formatZec(maxPer),
        perSession: b.totalCap,
        maxRecipientsPerRequest: 1,
        maxPaymentsPerWindow: 10,
        windowSeconds: 600,
      },
      memo: { denyPatterns: [] },
      trustedOrigins: ["agent"],
    },
  };
}
