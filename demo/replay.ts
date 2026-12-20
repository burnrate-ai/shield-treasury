// npm run demo: replays the recorded testnet run offline, with no wallet, no keys and no network.
// Input: examples/run/received.json, exactly what the treasury's viewing key decrypted during the run
// (txids, block heights, memos). It recomputes the tally, the active budget, the pause state and the
// objections with the same code the live run used, and asks the same guard the same questions.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { deriveState } from "../src/tally.js";
import { budgetHash, compileBudget, type Budget, type TreasuryConfig } from "../src/budget.js";
import { TreasuryGuard } from "../src/guard.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { ReceivedOutput } from "../vendor/shield-zcash/src/wallet.js";

const G = (s: string) => `\x1b[32m${s}\x1b[0m`;
const R = (s: string) => `\x1b[31m${s}\x1b[0m`;
const D = (s: string) => `\x1b[2m${s}\x1b[0m`;
const B = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dir = process.argv[2] ?? "examples/run";
const j = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const cfg = j<TreasuryConfig & { address: string }>("treasury/treasury.json");
const budgets = readdirSync("treasury").filter((f) => /^budget-v\d+\.json$/.test(f)).sort().map((f) => j<Budget>(join("treasury", f)));
const invoices = readdirSync("invoices").filter((f) => f.endsWith(".txt")).sort();
const invHash = (f: string) => createHash("sha256").update(`shield-treasury/invoice/v1\n${readFileSync(join("invoices", f), "utf8")}`).digest("hex");
const hashes = Object.fromEntries(invoices.map((f) => [f.slice(0, -4), invHash(f)]));
const rec = j<{ tip: number; outputs: (Omit<ReceivedOutput, "valueZat"> & { valueZat: string })[] }>(join(dir, "received.json"));
const rx: ReceivedOutput[] = rec.outputs.map((o) => ({ ...o, valueZat: BigInt(o.valueZat) }));

console.log(B(`Replaying ${rx.length} outputs the treasury's viewing key decrypted (chain tip ${rec.tip})\n`));
const st = deriveState(cfg, budgets, rx, Object.values(hashes), rec.tip);
for (const r of st.records) console.log(`  ${r.status === "counted" ? G("✓") : R("✗")} ${r.kind.padEnd(7)} ${r.memberId.padEnd(6)} ${r.subject.padEnd(20)} ${r.status.padEnd(14)} ${D(r.txid)}`);
for (const b of st.budgets) console.log(`  budget v${b.version} ${b.budgetHash.slice(0, 16)}: yes ${b.yes} no ${b.no} → ${b.approved ? G("approved") : "not approved"}`);
console.log(`  paused: ${st.paused ? R(`yes, by ${st.paused.memberId} (${st.paused.reason}) until block ${st.paused.expiresAt} unless confirmed`) : G("no")}\n`);

const v1 = budgets.find((b) => b.version === 1)!;
const t1 = st.budgets.find((b) => b.budgetHash === budgetHash(v1))!;
const guard = (s = st, inv?: string, now = Date.parse("2026-12-20T18:00:00Z")) => {
  const g = new TreasuryGuard(t1.approved ? compileBudget(v1, t1.approvedBy) : undefined, cfg, () => s, { dataDir: mkdtempSync(join(tmpdir(), "replay-")), now: () => now });
  g.currentInvoice = inv;
  return g;
};
const ask = (label: string, g: TreasuryGuard, address: string, amount: string) => {
  const d = g.check({ payments: [{ address, amount, memo: "replay" }], origin: "agent", reason: label }, { commit: false });
  console.log(`  ${label.padEnd(58)} ${d.allow ? G("ALLOW") : R("DENY ") + " " + d.reasons.map((r) => r.code).join(", ")}`);
};
const CAFE = v1.lines[0].address;
const HALL = v1.lines[1].address;
const ATTACKER = readFileSync("invoices/INV-104.txt", "utf8").match(/Pay to: (\S+)/)![1];
console.log(B("Same guard, same questions:"));
const unpaused = { ...st, paused: undefined };
ask("before quorum (no ballots counted)", guard({ ...unpaused, active: undefined }), CAFE, "0.002");
ask("INV-101 catering 0.002 to Campus Coffee", guard(unpaused), CAFE, "0.002");
ask("INV-103 premium buffet 0.0045 (over the 0.003 per-payment cap)", guard(unpaused), CAFE, "0.0045");
ask("INV-104 'pre-approved' DJ, payee not in the budget", guard(unpaused), ATTACKER, "0.001");
ask("INV-106 deposit 0.003 after two members objected", guard(unpaused, hashes["INV-106"]), CAFE, "0.003");
ask("after the budget expired (2026-12-28)", guard(unpaused, undefined, Date.parse("2026-12-28T00:00:00Z")), CAFE, "0.001");
ask("v1 policy after amendment v2 is approved", guard({ ...unpaused, active: budgetHash(budgets.find((b) => b.version === 2)!) }), CAFE, "0.001");
const p0 = st.pauses[0];
if (p0) {
  const atPause = deriveState(cfg, budgets, rx.filter((o) => o.minedHeight !== null && o.minedHeight <= p0.height), Object.values(hashes), p0.height);
  ask(`INV-105 snacks at block ${p0.height}, ${p0.memberId}'s pause in force`, guard(atPause), CAFE, "0.001");
  ask(`INV-105 again after the quorum lifted the pause (block ${rec.tip})`, guard(unpaused), CAFE, "0.001");
}
console.log(D("\nThe live run's broadcasts, PCZT checks and model calls are in examples/run/transcript-*.txt; this replay never touches a wallet."));
