// Builds the read-only members' page from the files the CLI writes (out/run, or examples/run for the
// recorded run). Static HTML, no framework, no secrets: public keys, budget, tally, decisions, txids.
//   npm run web:build -- [runDir] [outDir]

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { budgetHash, compileBudget, type Budget, type TreasuryConfig } from "../src/budget.js";
import type { TreasuryState } from "../src/tally.js";

const exp = (t: string) => `https://testnet.zcashexplorer.app/transactions/${t}`;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const tx = (t?: string) => (t ? `<a class="mono" href="${exp(t)}" target="_blank">${t.slice(0, 12)}…</a>` : "");

export function build(runDir = existsSync("out/run/state.json") ? "out/run" : "examples/run", outDir = "web/dist") {
  const j = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
  const cfg = j<TreasuryConfig & { address: string }>("treasury/treasury.json");
  const budgets = readdirSync("treasury").filter((f) => /^budget-v\d+\.json$/.test(f)).sort().map((f) => j<Budget>(join("treasury", f)));
  const st = j<TreasuryState>(join(runDir, "state.json"));
  const events = existsSync(join(runDir, "events.jsonl")) ? readFileSync(join(runDir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const pendingFile = readdirSync(runDir).find((f) => f.startsWith("pending"));
  const pending: Record<string, { start: number; amountZat: string; payee: string }> = pendingFile ? j(join(runDir, pendingFile)) : {};
  const active = budgets.find((b) => budgetHash(b) === st.active);
  const activeTally = st.budgets.find((b) => b.budgetHash === st.active);
  const compiled = active && activeTally ? compileBudget(active, activeTally.approvedBy) : undefined;
  const invoices = events.filter((e) => e.type === "invoice");
  const decisions = events.filter((e) => e.type === "decision" && e.where !== "pay");
  const files = readdirSync(runDir).filter((f) => /\.(csv|pdf)$/.test(f));

  const memberRows = cfg.members
    .map((m) => {
      const v = st.budgets.map((b) => `v${b.version}: ${b.voters[m.id] ? `<b class="${b.voters[m.id]}">${b.voters[m.id]}</b>` : "<span class=dim>–</span>"}`).join(" · ");
      return `<tr><td><b>${esc(m.name)}</b></td><td class="mono dim">${esc(m.publicKey.slice(0, 16))}…</td><td>${v}</td></tr>`;
    })
    .join("");
  const recRows = st.records
    .map((r) => `<tr><td>${esc(r.kind)}</td><td>${esc(r.memberId)}</td><td class="mono">${esc(r.subject)}</td><td class="${r.status === "counted" ? "ok" : "bad"}">${esc(r.status)}</td><td>${r.height ?? "unmined"}</td><td>${tx(r.txid)}</td></tr>`)
    .join("");
  const budgetCards = budgets
    .map((b) => {
      const t = st.budgets.find((x) => x.budgetHash === budgetHash(b))!;
      const state = st.active === t.budgetHash ? `<span class="pill ok">ACTIVE</span>` : t.approved ? `<span class="pill">superseded</span>` : `<span class="pill dimpill">not approved</span>`;
      return `<div class="card"><h3>v${b.version} · ${esc(b.title)} ${state}</h3>
<div class="mono small">budget_hash ${t.budgetHash}</div>
<table><tr><th>Line</th><th>Payee</th><th class=num>Per payment</th><th class=num>Total</th></tr>
${b.lines.map((l) => `<tr><td>${esc(l.id)}</td><td>${esc(l.payee)} <span class="mono dim">${esc(l.address.slice(0, 14))}…</span></td><td class=num>${l.maxPerPayment}</td><td class=num>${l.total}</td></tr>`).join("")}
</table><div class="small">Total cap ${b.totalCap} TAZ · valid until ${esc(b.validUntil)} · AI inference cap $${(b.inferenceCapCents / 100).toFixed(2)} · votes yes ${t.yes} / no ${t.no} (quorum ${cfg.quorum}, yes ≥ ${cfg.yesThreshold})</div></div>`;
    })
    .join("");
  const p = st.paused;
  const pauseBox = p
    ? `<div class="banner bad">PAUSED by ${esc(p.memberId)} · reason “${esc(p.reason)}” · memo ${tx(p.txid)} · ${p.confirmed ? "confirmed by quorum (until lifted)" : `ends by itself at block ${p.expiresAt} unless ${cfg.quorum} members confirm`} · confirms ${p.confirms.length} · lifts ${p.lifts.length}</div>`
    : `<div class="banner ok">Not paused. Any one member can pause payments for ${cfg.pause.blocks} blocks; a quorum confirms or lifts.</div>`;
  const invRows = invoices
    .map((e) => {
      const res = (e.results as { allow: boolean; codes: string[]; txid?: string }[]) ?? [];
      const dec = res.length ? res.map((r) => (r.allow ? `<b class="ok">ALLOW</b>` : `<b class="bad">DENY</b> <span class="mono small">${esc(r.codes.join(", "))}</span>`)).join("<br>") : `<span class=dim>no payment attempted</span>`;
      return `<tr><td>${esc(e.invoice)}</td><td class="mono small">${esc(String(e.invoiceHash).slice(0, 16))}</td><td>${dec}</td><td>${res.map((r) => tx(r.txid)).join(" ")}</td><td class=num>$${(e.overpay.cents / 100).toFixed(4)}<div class="small dim">${esc(e.backend ?? "overpay")}</div></td><td class=num>${e.feeZec} ZEC</td></tr>`;
    })
    .join("");
  const pendRows = Object.entries(pending)
    .map(([h, q]) => {
      const obj = st.objections[h] ?? [];
      const end = q.start + (cfg.objection?.windowBlocks ?? 0);
      return `<tr><td class="mono small">${h.slice(0, 16)}</td><td>${esc(q.payee)}</td><td class=num>${(Number(q.amountZat) / 1e8).toFixed(4)}</td><td>${q.start} → ${end}</td><td>${obj.length}/${cfg.objection?.vetoes} ${obj.map((o) => `${esc(o.memberId)} ${tx(o.txid)}`).join(", ")}</td><td>${obj.length >= (cfg.objection?.vetoes ?? 99) ? `<b class=bad>vetoed</b>` : st.tip >= end ? `<b class=ok>window over</b>` : "open"}</td></tr>`;
    })
    .join("");
  const decRows = decisions.map((d) => `<tr><td>${esc(d.where)}</td><td>${d.allow ? `<b class=ok>ALLOW</b>` : `<b class=bad>DENY</b>`}</td><td class="mono small">${esc(d.codes.join(", "))}</td><td class="small">${esc(d.messages.join("; "))}</td></tr>`).join("");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shield Treasury · ${esc(cfg.name)}</title>
<style>
body{font-family:system-ui,"Segoe UI",Arial,sans-serif;margin:0;background:#0f1115;color:#e6e8eb;font-size:14px}
main{max-width:1080px;margin:0 auto;padding:24px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;color:#f4b728;font-weight:600}h3{font-size:14px;margin:0 0 6px;font-weight:600}
.sub{color:#9aa4b2}.card{background:#171a21;border:1px solid #262b35;border-radius:8px;padding:12px 14px;margin:8px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #232833;vertical-align:top}th{color:#9aa4b2;font-weight:500}
.num{text-align:right}.mono{font-family:Consolas,monospace}.small{font-size:12px}.dim{color:#7b8494}
a{color:#7cb7ff;text-decoration:none}.ok{color:#3fb950}.bad{color:#f85149}.yes{color:#3fb950}.no{color:#f85149}
.pill{font-size:11px;border:1px solid #3d4452;border-radius:10px;padding:1px 8px;margin-left:6px;color:#9aa4b2}.pill.ok{border-color:#3fb950;color:#3fb950}
.banner{border-radius:8px;padding:10px 12px;margin:8px 0}.banner.ok{background:#12261a;border:1px solid #23863633}.banner.bad{background:#2a1414;border:1px solid #f85149}
pre{background:#171a21;border:1px solid #262b35;border-radius:8px;padding:10px;overflow:auto;font-size:12px}
</style></head><body><main>
<h1>Shield Treasury · ${esc(cfg.name)}</h1>
<div class="sub">The club voted once on a budget; the AI treasurer cannot spend a zatoshi outside it. Read-only members' view, built from the treasury's viewing key. Zcash testnet · chain tip ${st.tip}.</div>
${pauseBox}
<h2>Budget proposals</h2>${budgetCards}
<h2>Members and ballots (signed ed25519 memos, decrypted with the viewing key)</h2>
<table><tr><th>Member</th><th>Public key</th><th>Votes</th></tr>${memberRows}</table>
<div class="card"><table><tr><th>Kind</th><th>Member</th><th>Subject</th><th>Status</th><th>Block</th><th>Memo tx</th></tr>${recRows}</table></div>
<h2>Compiled Shield policy (from the active budget)</h2>
${compiled ? `<div class="small">budget_hash <span class=mono>${compiled.budgetHash}</span> · approved by ballots ${compiled.approvedBy.map(tx).join(" ")}</div><pre>${esc(JSON.stringify(compiled.policy, null, 2))}</pre>` : `<div class="banner bad">No approved budget: every payment is denied (no_approved_budget).</div>`}
<h2>Invoice queue: what the AI treasurer tried, and what the guard decided</h2>
<table><tr><th>Invoice</th><th>Invoice hash</th><th>Decision</th><th>Payout tx</th><th class=num>Inference cost</th><th class=num>Service fee</th></tr>${invRows}</table>
<h2>Large payments in the objection window</h2>
${pendRows ? `<table><tr><th>Invoice hash</th><th>Payee</th><th class=num>TAZ</th><th>Window (blocks)</th><th>Objections</th><th>State</th></tr>${pendRows}</table>` : `<div class=dim>none</div>`}
<h2>Other guard decisions (before quorum, what-ifs)</h2>
<table><tr><th>When</th><th>Decision</th><th>Codes</th><th>Why</th></tr>${decRows}</table>
<h2>Books (from the viewing key)</h2>
<div>${files.map((f) => `<a href="${f}">${f}</a>`).join(" · ") || "<span class=dim>not generated yet</span>"}</div>
<p class="small dim">Who voted how is visible to holders of the treasury's viewing key (the members), not to the public chain. Secret ballots are on the roadmap. Testnet only. Source: <a href="https://github.com/burnrate-ai/shield-treasury">github.com/burnrate-ai/shield-treasury</a></p>
</main></body></html>`;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  for (const f of files) copyFileSync(join(runDir, f), join(outDir, f));
  return join(outDir, "index.html");
}

if (process.argv[1]?.endsWith("build.ts")) console.log(`wrote ${build(process.argv[2], process.argv[3])}`);
