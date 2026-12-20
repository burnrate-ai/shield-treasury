// Builds the read-only members' page from the files the CLI writes (out/run, or examples/run for the
// recorded run). Static HTML, no framework, no trackers, no secrets: public keys, budget, tally,
// decisions, txids. Every number on the page is computed from the run's own files.
//   npm run web:build -- [runDir] [outDir]

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { budgetHash, compileBudget, type Budget, type TreasuryConfig } from "../src/budget.js";
import type { TreasuryState } from "../src/tally.js";

const REPO = "https://github.com/burnrate-ai/shield-treasury";
const exp = (t: string) => `https://testnet.zcashexplorer.app/transactions/${t}`;
const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/â€¦/g, "…")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (s: string, a = 10, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);
const tx = (t?: string, label = "memo") =>
  t ? `<a class="txl mono" href="${exp(t)}" target="_blank" rel="noopener" title="${t}">${label} ${t.slice(0, 8)}… ↗</a>` : "";
const copy = (full: string, shown = short(full)) =>
  `<button class="cp mono" data-copy="${esc(full)}" title="Copy ${esc(full)}">${esc(shown)}<span class="cpi" aria-hidden="true">⧉</span></button>`;
const taz = (n: number) => `${Number(n.toFixed(6))}`;
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

const REASONS: Record<string, string> = {
  no_approved_budget: "No budget has reached quorum yet, so nothing can be paid.",
  pending_objection_window: "Large payment: held in the objection window so members can veto it.",
  over_per_payment_limit: "Above the per-payment limit the members approved for this payee.",
  over_per_request_limit: "The request total is above the per-request limit.",
  over_session_limit: "Would push spending past the budget's total cap.",
  recipient_not_allowlisted: "Payee is not a line in the approved budget.",
  split_payment: "Looks like a split payment: together with recent payments it exceeds the per-payment cap.",
  treasury_paused: "A member paused the treasury; payments wait until the pause ends or is lifted.",
  vetoed_by_members: "Vetoed: enough members objected inside the window.",
  budget_expired: "The approved budget has expired.",
  superseded_budget: "Members approved a newer budget; the old policy must be recompiled.",
  rate_limited: "Too many payments inside the rate window.",
  untrusted_origin: "The request did not come from a trusted origin.",
  memo_leak: "The outgoing memo would leak data the policy forbids.",
};
const reason = (c: string) => REASONS[c] ?? c.replace(/_/g, " ");

type Ev = Record<string, any>;

export function build(runDir = existsSync("out/run/state.json") ? "out/run" : "examples/run", outDir = "web/dist", page = "index.html") {
  const j = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
  const cfg = j<TreasuryConfig & { address: string }>("treasury/treasury.json");
  const budgets = readdirSync("treasury").filter((f) => /^budget-v\d+\.json$/.test(f)).sort().map((f) => j<Budget>(join("treasury", f)));
  const st = j<TreasuryState>(join(runDir, "state.json"));
  const events: Ev[] = existsSync(join(runDir, "events.jsonl"))
    ? readFileSync(join(runDir, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const pendingFile = readdirSync(runDir).find((f) => f.startsWith("pending"));
  const pending: Record<string, { start: number; amountZat: string; payee: string }> = pendingFile ? j(join(runDir, pendingFile)) : {};
  const active = budgets.find((b) => budgetHash(b) === st.active);
  const activeTally = st.budgets.find((b) => b.budgetHash === st.active);
  const compiled = active && activeTally ? compileBudget(active, activeTally.approvedBy) : undefined;
  const files = readdirSync(runDir).filter((f) => /\.(csv|pdf)$/.test(f));
  const memberName = (id: string) => cfg.members.find((m) => m.id === id)?.name ?? id;

  // Chain tip known at a wall-clock moment (from the CLI's state snapshots), to place payments on the block axis.
  const tips = events.filter((e) => e.type === "state" && typeof e.tip === "number").map((e) => ({ t: e.t as string, tip: e.tip as number }));
  const tipAt = (t: string) => tips.filter((s) => s.t <= t).pop()?.tip;

  const invoices = events.filter((e) => e.type === "invoice");
  const payDecisions = events.filter((e) => e.type === "decision" && e.where === "pay");
  const otherDecisions = events.filter((e) => e.type === "decision" && e.where !== "pay");
  // Pair each invoice attempt with the guard decision that preceded it (same invoice hash).
  const attempts = invoices.map((inv) => {
    const dec = [...payDecisions].reverse().find((d) => d.invoiceHash === inv.invoiceHash && d.t <= inv.t);
    return { inv, dec };
  });
  const payments = payDecisions.filter((d) => d.allow && d.txid);
  const spentBy = (payeeName: string) => payments.filter((p) => p.payee === payeeName).reduce((a, p) => a + Number(p.amount), 0);
  const spent = payments.reduce((a, p) => a + Number(p.amount), 0);
  const allowed = attempts.filter((a) => a.inv.results?.some((r: Ev) => r.allow)).length;
  const denied = attempts.length - allowed;
  const overpayAttempts = invoices.filter((e) => e.backend === "overpay");
  const fallbackAttempts = invoices.filter((e) => e.backend && e.backend !== "overpay");
  const overpayCents = overpayAttempts.reduce((a, e) => a + (e.overpay?.cents ?? 0), 0);
  const overpayOrders = overpayAttempts.reduce((a, e) => a + (e.overpay?.orders?.length ?? 0), 0);
  const report = events.filter((e) => e.type === "report").pop();
  const ballots = st.records.filter((r) => r.kind === "yes" || r.kind === "no");
  const forged = st.records.filter((r) => r.status !== "counted");
  const cap = active ? Number(active.totalCap) : 0;
  const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

  // ---------- hero ----------
  const p = st.paused;
  const status = p
    ? `<span class="pill bad"><i></i>Paused by ${esc(memberName(p.memberId))}</span>`
    : active
      ? `<span class="pill ok"><i></i>Active budget v${active.version ?? 1}</span>`
      : `<span class="pill warn"><i></i>No approved budget</span>`;
  const stats = [
    [`${taz(spent)} <small>/ ${taz(cap)} TAZ</small>`, "spent of the approved budget", `<div class="bar"><span style="width:${pct(spent, cap)}%"></span></div>`],
    [`${allowed} <small>paid</small> · ${denied} <small>denied</small>`, "AI treasurer payment attempts", ""],
    [`${ballots.filter((r) => r.status === "counted").length} <small>counted</small> · ${forged.length} <small>rejected</small>`, "signed ballots read with the viewing key", ""],
    [`$${(overpayCents / 100).toFixed(4)}`, `inference via Overpay · ${overpayOrders} orders`, ""],
  ]
    .map(([v, l, x]) => `<div class="stat"><div class="sv">${v}</div><div class="sl">${l}</div>${x}</div>`)
    .join("");

  const flow = [
    ["Vote", "#members", "Signed memo ballots"],
    ["Budget", "#budget", "Lines, caps, expiry"],
    ["Policy", "#policy", "Compiled from budget_hash"],
    ["AI treasurer", "#invoices", "Reads invoices, proposes"],
    ["Shield check", "#invoices", "ALLOW or DENY + reason"],
    ["Payment", "#timeline", "Shielded tx on testnet"],
  ]
    .map(([t, h, d], i) => `<a class="step" href="${h}"><span class="sn">${i + 1}</span><span class="st">${t}</span><span class="sd">${d}</span></a>`)
    .join(`<span class="arr" aria-hidden="true">→</span>`);

  // ---------- budgets ----------
  const budgetCards = budgets
    .map((b) => {
      const t = st.budgets.find((x) => x.budgetHash === budgetHash(b))!;
      const isActive = st.active === t.budgetHash;
      const badge = isActive ? `<span class="pill ok"><i></i>v${b.version} · active</span>` : t.approved ? `<span class="pill">v${b.version} · superseded</span>` : `<span class="pill muted">v${b.version} · not approved</span>`;
      const lines = b.lines
        .map((l) => {
          const s = isActive ? spentBy(`${l.id}:${l.payee}`) : 0;
          const tot = Number(l.total);
          return `<div class="line"><div class="lh"><div><div class="ln">${esc(l.payee)} <span class="tag">${esc(l.id)}</span></div>${copy(l.address)}</div>
<div class="lnum"><b>${isActive ? taz(s) : "—"}</b> / ${esc(l.total)} TAZ<div class="dim small">max ${esc(l.maxPerPayment)} per payment</div></div></div>
${isActive ? `<div class="bar"><span style="width:${pct(s, tot)}%"></span></div>` : ""}</div>`;
        })
        .join("");
      return `<article class="card ${isActive ? "card-active" : "card-dim"}">
<header class="ch"><div><h3>${esc(b.title)}</h3><div class="dim small">budget_hash ${copy(t.budgetHash, short(t.budgetHash, 12, 8))}</div></div>${badge}</header>
${lines}
<div class="meta"><span>Total cap <b>${esc(b.totalCap)} TAZ</b></span><span>Valid until <b>${esc(b.validUntil.slice(0, 10))}</b></span><span>AI inference cap <b>$${(b.inferenceCapCents / 100).toFixed(2)}</b></span><span>Votes <b class="ok">${t.yes} yes</b> / <b class="bad">${t.no} no</b> · quorum ${cfg.quorum}, yes ≥ ${cfg.yesThreshold}${t.approvedAt ? ` · approved at block ${t.approvedAt}` : ""}</span></div>
${!t.approved ? `<p class="note">Proposed amendment. It changes nothing until members approve it with signed ballots; the AI treasurer keeps spending under v${active?.version ?? 1} only.</p>` : ""}
</article>`;
    })
    .join("");

  // ---------- members ----------
  const memberCards = cfg.members
    .map((m) => {
      const chips = st.budgets
        .map((b) => {
          const v = b.voters[m.id];
          return `<span class="chip ${v ?? "none"}">v${b.version} ${v ? (v === "yes" ? "✓ yes" : "✕ no") : "no vote"}</span>`;
        })
        .join("");
      const mine = st.records.filter((r) => r.memberId === m.id && (r.kind === "yes" || r.kind === "no"));
      return `<div class="member"><div class="av">${esc(initials(m.name))}</div><div class="mb"><div class="mn">${esc(m.name)}</div><div class="dim small mono" title="${esc(m.publicKey)}">ed25519 ${esc(short(m.publicKey, 8, 4))}</div><div class="chips">${chips}</div>
<div class="small">${mine.map((r) => (r.status === "counted" ? `<span class="ok">counted</span> ${tx(r.txid, "ballot")}` : `<span class="bad">rejected (${esc(r.status.replace(/_/g, " "))})</span> ${tx(r.txid, "memo")}`)).join("<br>")}</div></div></div>`;
    })
    .join("");
  const forgedBox = forged.length
    ? `<div class="alert bad"><b>${forged.length} forged ballot${forged.length > 1 ? "s" : ""} rejected.</b> ${forged
        .map((r) => `A memo claiming to be ${esc(memberName(r.memberId))}'s ${esc(r.kind)} vote failed the ed25519 signature check (${esc(r.status.replace(/_/g, " "))}) and was not counted. ${tx(r.txid)} · block ${r.height ?? "unmined"}`)
        .join("<br>")}</div>`
    : "";

  // ---------- timeline ----------
  type Item = { h: number; approx?: boolean; icon: string; cls: string; title: string; body: string };
  const items: Item[] = [];
  const kindTxt: Record<string, [string, string, string]> = {
    yes: ["✓", "ok", "voted yes"],
    no: ["✕", "bad", "voted no"],
    object: ["⚑", "warn", "objected to invoice"],
    freeze: ["❚❚", "bad", "paused the treasury"],
    lift: ["▶", "ok", "voted to lift the pause"],
    confirm: ["❚❚", "bad", "confirmed the pause"],
  };
  for (const r of st.records) {
    const [icon, cls, verb] = kindTxt[r.kind] ?? ["•", "", r.kind];
    const ok = r.status === "counted";
    items.push({
      h: r.height ?? Infinity,
      icon: ok ? icon : "✕",
      cls: ok ? cls : "bad",
      title: ok ? `${esc(memberName(r.memberId))} ${verb}` : `Forged ${esc(r.kind)} ballot for ${esc(memberName(r.memberId))} rejected`,
      body: `${r.kind === "freeze" ? `reason “${esc(r.subject)}” · ` : r.kind === "yes" || r.kind === "no" ? `budget ${esc(r.subject)} · ` : `subject ${esc(r.subject)} · `}${tx(r.txid)}`,
    });
  }
  for (const b of st.budgets)
    if (b.approvedAt) items.push({ h: b.approvedAt, icon: "★", cls: "gold", title: `Budget v${b.version} reached quorum`, body: `${b.yes} yes / ${b.no} no · the policy is compiled from this budget_hash` });
  for (const [h, q] of Object.entries(pending))
    items.push({ h: q.start, icon: "⏳", cls: "warn", title: `Objection window opened: ${esc(q.payee.split(":").pop())}`, body: `${taz(Number(q.amountZat) / 1e8)} TAZ · invoice ${h.slice(0, 12)} · members can veto for ${cfg.objection?.windowBlocks} blocks` });
  for (const d of payments)
    items.push({ h: tipAt(d.t) ?? 0, approx: true, icon: "⬈", cls: "gold", title: `Paid ${esc(d.amount)} TAZ to ${esc(String(d.payee).split(":").pop())}`, body: `${esc(d.invoice)} · Shield ALLOW · ${tx(d.txid, "payout")}` });
  for (const d of payDecisions.filter((x) => x.codes?.includes("vetoed_by_members") || x.codes?.includes("treasury_paused")))
    items.push({ h: tipAt(d.t) ?? 0, approx: true, icon: "⛔", cls: "bad", title: `Blocked ${esc(d.invoice)}`, body: esc(reason(d.codes[0])) });
  items.sort((a, b) => a.h - b.h);
  const timeline = items
    .map((i) => `<li class="ti ${i.cls}"><span class="tic">${i.icon}</span><div class="tb"><div class="tt">${i.title}</div><div class="small dim">${i.body}</div></div><span class="th mono">${i.h === Infinity ? "unmined" : `${i.approx ? "≈ " : ""}#${i.h}`}</span></li>`)
    .join("");

  // ---------- invoices ----------
  const invCards = attempts
    .map(({ inv, dec }, n) => {
      const res = (inv.results as { allow: boolean; codes: string[]; txid?: string }[]) ?? [];
      const ok = res.some((r) => r.allow);
      const codes = [...new Set(res.flatMap((r) => r.codes))];
      const isOverpay = inv.backend === "overpay";
      const amount = dec?.amount ? `${esc(dec.amount)} TAZ` : "";
      const payee = dec?.payee ? esc(String(dec.payee).split(":").pop()) : "";
      return `<article class="inv ${ok ? "allow" : "deny"}">
<div class="ih"><div><span class="mono dim small">#${n + 1}</span> <b class="iname">${esc(inv.invoice)}</b> <span class="dim">${payee}${amount ? ` · ${amount}` : ""}</span></div><span class="badge ${ok ? "ok" : "bad"}">${ok ? "ALLOW" : "DENY"}</span></div>
<div class="ir">${ok ? `Within the approved budget. ${res.map((r) => tx(r.txid, "payout")).join(" ")}` : codes.map((c) => `<div>${esc(reason(c))} <code>${esc(c)}</code></div>`).join("")}</div>
${dec?.messages?.length ? `<div class="small dim">Guard: ${esc(dec.messages.join("; "))}</div>` : ""}
<div class="ifoot small"><span>AI inference <b>$${((inv.overpay?.cents ?? 0) / 100).toFixed(4)}</b> · ${isOverpay ? `<span class="ok">Overpay</span>${inv.overpay?.model ? ` · ${esc(inv.overpay.model)}` : ""} · ${inv.overpay?.orders?.length ?? 0} orders` : `<span class="warn">fallback, logged: ${esc(inv.backend)}</span>`}</span><span>service fee <b>${esc(inv.feeZec)} TAZ</b></span><span class="mono dim">${esc(String(inv.invoiceHash).slice(0, 12))}</span></div>
</article>`;
    })
    .join("");
  const pendCards = Object.entries(pending)
    .map(([h, q]) => {
      const obj = st.objections[h] ?? [];
      const end = q.start + (cfg.objection?.windowBlocks ?? 0);
      const vetoed = obj.length >= (cfg.objection?.vetoes ?? 99);
      const state = vetoed ? `<span class="badge bad">VETOED</span>` : st.tip >= end ? `<span class="badge ok">WINDOW OVER</span>` : `<span class="badge warn">OPEN</span>`;
      return `<div class="pend"><div><b>${esc(q.payee.split(":").pop())}</b> · ${taz(Number(q.amountZat) / 1e8)} TAZ <span class="dim small mono">${h.slice(0, 12)}</span><div class="small dim">blocks ${q.start} → ${end} · objections ${obj.length}/${cfg.objection?.vetoes} ${obj.map((o) => `${esc(memberName(o.memberId))} ${tx(o.txid)}`).join(" ")}</div></div>${state}</div>`;
    })
    .join("");
  const otherCards = otherDecisions
    .map((d) => `<div class="pend"><div><b>${esc(String(d.where).replace(/-/g, " "))}</b>${d.invoice ? ` · ${esc(d.invoice)}` : ""}<div class="small dim">${esc(reason(d.codes?.[0] ?? ""))}</div></div><span class="badge ${d.allow ? "ok" : "bad"}">${d.allow ? "ALLOW" : "DENY"}</span></div>`)
    .join("");

  // ---------- policy ----------
  const pol = compiled?.policy as Ev | undefined;
  const policyHtml =
    pol && compiled
      ? `<div class="grid2">
<div class="card"><h3>Allowlist (only these payees)</h3>${(pol.allowlist as Ev[]).map((a) => `<div class="kv"><span>${esc(String(a.name).split(":").pop())} <span class="tag">${esc(String(a.name).split(":")[0])}</span><br>${copy(a.address)}</span><b>≤ ${esc(a.maxPerPayment)} TAZ</b></div>`).join("")}</div>
<div class="card"><h3>Limits</h3>
<div class="kv"><span>Per payment</span><b>${esc(pol.limits.perPayment)} TAZ</b></div>
<div class="kv"><span>Per request</span><b>${esc(pol.limits.perRequest)} TAZ</b></div>
<div class="kv"><span>Whole budget (session)</span><b>${esc(pol.limits.perSession)} TAZ</b></div>
<div class="kv"><span>Recipients per request</span><b>${esc(pol.limits.maxRecipientsPerRequest)}</b></div>
<div class="kv"><span>Payments per window</span><b>${esc(pol.limits.maxPaymentsPerWindow)} / ${Math.round(Number(pol.limits.windowSeconds) / 60)} min</b></div>
<div class="kv"><span>Large payments (≥ ${esc(cfg.objection?.atLeast)} TAZ)</span><b>${cfg.objection?.windowBlocks}-block objection window, ${cfg.objection?.vetoes} vetoes</b></div>
<div class="kv"><span>Emergency pause</span><b>any 1 member, ${cfg.pause.blocks} blocks</b></div>
<div class="kv"><span>Valid until</span><b>${esc(compiled.validUntil.slice(0, 10))}</b></div>
</div></div>
<div class="small dim">Compiled from budget_hash ${copy(compiled.budgetHash, short(compiled.budgetHash, 12, 8))} · approved by ${compiled.approvedBy.map((t) => tx(t, "ballot")).join(" ")}</div>
<details class="raw"><summary>Show raw policy JSON</summary><pre>${esc(JSON.stringify(compiled, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2))}</pre></details>`
      : `<div class="alert bad">No approved budget: every payment is denied (<code>no_approved_budget</code>).</div>`;

  const css = `
:root{--bg:#0b0d10;--bg2:#111419;--card:#151920;--line:#232a35;--tx:#e7e9ee;--dim:#8b95a5;--gold:#f4b728;--ok:#3fb950;--bad:#f2645a;--warn:#e3a33b;--r:12px}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:#9cc4ff;text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.mono,code,pre{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace}
code{font-size:12px;background:#1d222b;border:1px solid var(--line);border-radius:5px;padding:0 5px;color:var(--dim)}
.dim{color:var(--dim)}.small{font-size:13px}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
b{font-weight:500}
nav{position:sticky;top:0;z-index:5;background:rgba(11,13,16,.85);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav .wrap{display:flex;align-items:center;gap:20px;height:54px;overflow-x:auto;white-space:nowrap}
.logo{display:flex;align-items:center;gap:9px;color:var(--tx);font-weight:500;margin-right:auto}.logo:hover{text-decoration:none}
.logo svg{flex:none}nav a.nl{color:var(--dim);font-size:14px}nav a.nl:hover{color:var(--tx);text-decoration:none}
.hero{padding:56px 0 28px;background:radial-gradient(900px 320px at 15% -10%,rgba(244,183,40,.14),transparent 70%)}
.eyebrow{color:var(--gold);font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:10px}
h1{font-size:clamp(28px,5vw,48px);line-height:1.08;margin:0 0 14px;font-weight:700;letter-spacing:-.02em}
.lede{font-size:clamp(16px,2vw,19px);color:#c5cad3;max-width:720px;margin:0 0 20px}
.hrow{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:28px}
.pill{display:inline-flex;align-items:center;gap:7px;font-size:13px;border:1px solid var(--line);border-radius:999px;padding:4px 11px;color:var(--dim);background:var(--bg2);white-space:nowrap}
.pill i{width:7px;height:7px;border-radius:50%;background:currentColor}
.pill.ok{color:var(--ok);border-color:rgba(63,185,80,.4)}.pill.bad{color:var(--bad);border-color:rgba(242,100,90,.45)}.pill.warn{color:var(--warn)}.pill.muted{opacity:.8}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:16px;min-width:0}
.sv{font-size:24px;font-weight:500;letter-spacing:-.01em}.sv small{font-size:14px;color:var(--dim);font-weight:400}.sl{color:var(--dim);font-size:13px;margin-top:2px}
.bar{height:6px;background:#222833;border-radius:99px;overflow:hidden;margin-top:10px}.bar span{display:block;height:100%;background:linear-gradient(90deg,#d99a12,var(--gold));border-radius:99px}
.flow{display:flex;align-items:stretch;gap:6px;margin:28px 0 0;overflow-x:auto;padding-bottom:4px}
.step{flex:1;min-width:128px;background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--tx);display:flex;flex-direction:column;gap:2px}
.step:hover{border-color:var(--gold);text-decoration:none}.sn{font-size:11px;color:var(--gold)}.st{font-weight:500}.sd{font-size:12px;color:var(--dim)}
.arr{align-self:center;color:#4b5462}
section{padding:40px 0 8px;scroll-margin-top:56px}
h2{font-size:22px;font-weight:500;margin:0 0 4px;letter-spacing:-.01em}.sub{color:var(--dim);margin:0 0 18px;max-width:760px}
h3{font-size:16px;font-weight:500;margin:0 0 4px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:18px;margin-bottom:14px;min-width:0}
.card-active{border-color:rgba(244,183,40,.45);box-shadow:0 0 0 1px rgba(244,183,40,.08) inset}.card-dim{opacity:.82}
.ch{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:14px}
.line{padding:12px 0;border-top:1px solid var(--line)}.lh{display:flex;justify-content:space-between;gap:12px}
.ln{font-weight:500;margin-bottom:4px}.lnum{text-align:right;white-space:nowrap}
.tag{font-size:11px;color:var(--dim);border:1px solid var(--line);border-radius:5px;padding:0 5px;margin-left:4px;font-weight:400}
.meta{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:13px;color:var(--dim);padding-top:12px;border-top:1px solid var(--line)}.meta b{color:var(--tx)}
.note{font-size:13px;color:var(--warn);margin:12px 0 0}
.cp{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dim);background:#1b2028;border:1px solid var(--line);border-radius:6px;padding:2px 7px;cursor:pointer;max-width:100%}
.cp:hover{color:var(--tx);border-color:#3a4352}.cp.done{color:var(--ok)}.cpi{opacity:.7}
.members{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.member{display:flex;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:16px;min-width:0}
.av{flex:none;width:42px;height:42px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#3a2d0b,#6b4f0f);color:var(--gold);font-weight:500}
.mb{min-width:0}.mn{font-weight:500}.chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.chip{font-size:12px;border-radius:999px;padding:2px 9px;border:1px solid var(--line);color:var(--dim)}.chip.yes{color:var(--ok);border-color:rgba(63,185,80,.4);background:rgba(63,185,80,.08)}.chip.no{color:var(--bad);border-color:rgba(242,100,90,.4)}
.txl{font-size:12px;white-space:nowrap}
.alert{border-radius:var(--r);padding:14px 16px;margin-top:12px;font-size:14px}.alert.bad{background:rgba(242,100,90,.08);border:1px solid rgba(242,100,90,.35)}
.tl{list-style:none;margin:0;padding:0;position:relative}.tl:before{content:"";position:absolute;left:17px;top:8px;bottom:8px;width:1px;background:var(--line)}
.ti{display:flex;gap:14px;align-items:flex-start;padding:9px 0;position:relative}
.tic{flex:none;width:35px;height:35px;border-radius:50%;display:grid;place-items:center;background:var(--bg2);border:1px solid var(--line);font-size:13px;z-index:1}
.ti.ok .tic{color:var(--ok);border-color:rgba(63,185,80,.45)}.ti.bad .tic{color:var(--bad);border-color:rgba(242,100,90,.45)}.ti.warn .tic{color:var(--warn);border-color:rgba(227,163,59,.45)}.ti.gold .tic{color:var(--gold);border-color:rgba(244,183,40,.55)}
.tb{flex:1;min-width:0;padding-top:6px}.tt{font-weight:500}.th{flex:none;font-size:12px;color:var(--dim);padding-top:8px}
.invs{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.inv{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--line);border-radius:var(--r);padding:14px 16px;display:flex;flex-direction:column;gap:8px;min-width:0;overflow-wrap:anywhere}
.inv.allow{border-left-color:var(--ok)}.inv.deny{border-left-color:var(--bad)}
.ih{display:flex;justify-content:space-between;gap:10px;align-items:center}.iname{font-weight:500}
.badge{font-size:11px;letter-spacing:.06em;border-radius:6px;padding:3px 8px;font-weight:500;white-space:nowrap}
.badge.ok{background:rgba(63,185,80,.14);color:var(--ok)}.badge.bad{background:rgba(242,100,90,.14);color:var(--bad)}.badge.warn{background:rgba(227,163,59,.14);color:var(--warn)}
.ir{font-size:14px}.ifoot{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--dim);border-top:1px solid var(--line);padding-top:8px;margin-top:auto}.ifoot b{color:var(--tx)}
.pend{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line);min-width:0}.pend:first-of-type{border-top:0}.pend>div{min-width:0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.kv{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-top:1px solid var(--line);font-size:14px}.kv:first-of-type{border-top:0}.kv span{color:var(--dim);min-width:0}.kv b{text-align:right}
details.raw{margin-top:12px}details.raw summary{cursor:pointer;color:var(--dim);font-size:14px}
pre{background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:14px;font-size:12px;white-space:pre-wrap;word-break:break-all;max-height:420px;overflow:auto}
.books{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.btn{display:inline-flex;align-items:center;gap:8px;border-radius:9px;padding:9px 16px;border:1px solid var(--line);background:var(--card);color:var(--tx);font-size:14px;max-width:100%}
.btn.primary{background:var(--gold);border-color:var(--gold);color:#1a1405;font-weight:500}.btn:hover{text-decoration:none;filter:brightness(1.08)}
footer{margin-top:48px;border-top:1px solid var(--line);padding:24px 0 40px;color:var(--dim);font-size:13px}
footer .wrap{display:flex;flex-wrap:wrap;gap:8px 24px;justify-content:space-between}
@media (max-width:900px){.stats{grid-template-columns:repeat(2,1fr)}.members{grid-template-columns:1fr}.invs,.grid2{grid-template-columns:1fr}.flow .arr{display:none}.flow{display:grid;grid-template-columns:repeat(3,1fr)}.step{min-width:0}}
@media (max-width:560px){.wrap{padding:0 14px}.hero{padding-top:32px}.stats{grid-template-columns:1fr 1fr;gap:8px}.stat{padding:12px}.sv{font-size:19px}.flow{grid-template-columns:repeat(2,1fr)}nav a.nl{display:none}nav a.nl.gh{display:inline}.lh{flex-direction:column}.lnum{text-align:left}.ch{flex-direction:column}.th{display:none}.kv{flex-direction:column;gap:2px}.kv b{text-align:left}.pend{flex-direction:column;align-items:flex-start}}
`;
  const logo = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 20 6v6c0 4.6-3.4 8.3-8 9.5C7.4 20.3 4 16.6 4 12V6l8-3.5Z" stroke="#F4B728" stroke-width="1.6"/><path d="M9 9h6l-6 6h6M12 7.5V9M12 15v1.5" stroke="#F4B728" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shield Treasury · ${esc(cfg.name)}</title>
<meta name="description" content="A club votes once on a budget; its AI treasurer cannot spend a zatoshi outside it. Zcash testnet prototype.">
<style>${css}</style></head><body>
<nav><div class="wrap"><a class="logo" href="#top">${logo}Shield Treasury</a><a class="nl" href="./">← Member app</a><a class="nl" href="#budget">Budget</a><a class="nl" href="#members">Members</a><a class="nl" href="#timeline">Timeline</a><a class="nl" href="#invoices">Invoices</a><a class="nl" href="#policy">Policy</a><a class="nl" href="#books">Books</a><a class="nl gh" href="${REPO}" target="_blank" rel="noopener">GitHub ↗</a></div></nav>
<header class="hero" id="top"><div class="wrap">
<div class="eyebrow">${esc(cfg.name)} · members' view</div>
<h1>A club votes once on a budget. Its AI treasurer cannot spend a zatoshi outside it.</h1>
<p class="lede">Members sign ballots in shielded Zcash memos. The approved budget compiles into a Shield policy, and every payment the AI treasurer proposes is checked against it before anything leaves the wallet.</p>
<div class="hrow">${status}<span class="pill"><i style="background:var(--gold)"></i>Zcash testnet · chain tip #${st.tip}</span><span class="pill">${cfg.members.length} members · quorum ${cfg.quorum}</span></div>
<div class="stats">${stats}</div>
<div class="flow">${flow}</div>
</div></header>
<main class="wrap">
<section id="budget"><h2>Budget</h2><p class="sub">What the members approved, line by line. Spending is counted from payments the guard allowed; a newer version does nothing until it is voted in.</p>${budgetCards}</section>
<section id="members"><h2>Members and ballots</h2><p class="sub">Each ballot is an ed25519-signed memo sent to the treasury's shielded address and read with its viewing key. The public chain shows neither the votes nor the voters.</p><div class="members">${memberCards}</div>${forgedBox}</section>
<section id="timeline"><h2>Governance timeline</h2><p class="sub">Votes, objections, pauses and payments ordered by block height. Payments are placed at the chain tip seen when they were sent (≈).</p><div class="card"><ul class="tl">${timeline}</ul></div></section>
<section id="invoices"><h2>Invoice queue</h2><p class="sub">What the AI treasurer tried to pay, and what Shield decided. Inference is bought per call through Overpay; when Overpay was unavailable the fallback is logged, never hidden.</p>
<div class="invs">${invCards}</div>
${pendCards ? `<div class="card" style="margin-top:14px"><h3>Large payments held for objections</h3>${pendCards}</div>` : ""}
${otherCards ? `<div class="card"><h3>Other guard checks</h3><div class="small dim" style="margin-bottom:4px">Before quorum, and what-if tests against an expired and a superseded budget.</div>${otherCards}</div>` : ""}
<div class="small dim">Inference total: $${(overpayCents / 100).toFixed(4)} across ${overpayAttempts.length} Overpay-paid attempts${fallbackAttempts.length ? `; ${fallbackAttempts.length} attempts ran on the logged fallback at $0 recorded cost` : ""}${report?.summaryCents ? `; books summary $${(report.summaryCents / 100).toFixed(4)}` : ""}.</div></section>
<section id="policy"><h2>Shield policy</h2><p class="sub">The rules the guard enforces, compiled mechanically from the approved budget. The AI cannot edit them.</p>${policyHtml}</section>
<section id="books"><h2>Books</h2><p class="sub">Generated from a view-only wallet: the viewing key can read every payment and memo, but cannot spend.</p>
<div class="books">${files.map((f, i) => `<a class="btn ${i === 0 ? "primary" : ""}" href="${f}" download>⤓ ${f.endsWith(".pdf") ? "PDF" : "CSV"} · ${esc(f)}</a>`).join("") || `<span class="dim">not generated yet</span>`}</div></section>
</main>
<footer><div class="wrap"><span>Zcash testnet · prototype · not audited. Who voted how is visible to viewing-key holders (the members), not to the public chain.</span><span><a href="${REPO}" target="_blank" rel="noopener">github.com/burnrate-ai/shield-treasury</a> · built with Claude Code</span></div></footer>
<script>document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".cp");if(!b)return;var v=b.getAttribute("data-copy");(navigator.clipboard?navigator.clipboard.writeText(v):Promise.reject()).then(function(){b.classList.add("done");setTimeout(function(){b.classList.remove("done")},1200)}).catch(function(){window.prompt("Copy:",v)})});</script>
</body></html>`;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, page), html);
  for (const f of files) copyFileSync(join(runDir, f), join(outDir, f));
  return join(outDir, page);
}

if (process.argv[1]?.endsWith("build.ts")) console.log(`wrote ${build(process.argv[2], process.argv[3])}`);
