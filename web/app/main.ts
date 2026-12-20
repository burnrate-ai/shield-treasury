// Member app UI. Vanilla TS, hash routes, state in localStorage. The treasury data is a snapshot of
// the recorded testnet run embedded at build time; every action produces a signed memo inside a
// ZIP 321 payment request that the member sends from their own wallet.

import qrcode from "qrcode-generator";
import { sha256 } from "@noble/hashes/sha2.js";
import * as core from "./core.js";
import type { Budget, BudgetLine, Kind } from "./core.js";

// ---------- data ----------
interface Member { id: string; name: string; publicKey: string }
interface BudgetRow { budget: Budget; hash: string; yes: number; no: number; approved: boolean; approvedAt: number | null; voters: Record<string, "yes" | "no">; active: boolean; spentByLine: Record<string, number> }
interface Invoice { id: string; hash: string; amount: string; line: string; payee: string; status: "paid" | "denied"; codes: string[]; messages: string[]; txid: string | null; paidAt: number | null; attempts: { t: string; allow: boolean; codes: string[] }[]; costCents: number; overpayOrders: number; fallbackRuns: number; overpayRuns: number; model: string | null; held: { start: number; end: number } | null; objections: { member: string; txid: string; height: number }[] }
interface Pause { txid: string; memberId: string; reason: string; height: number; expiresAt: number; confirms: string[]; lifts: string[]; confirmed: boolean; lifted: boolean }
interface Data {
  treasury: { id: string; name: string; address: string; members: Member[]; quorum: number; yesThreshold: number; pause: { blocks: number }; objection?: { atLeast: string; windowBlocks: number; vetoes: number } };
  tip: number; activeHash: string | null; paused: Pause | null; pauses: Pause[]; budgets: BudgetRow[]; spent: number; invoices: Invoice[];
  activity: { t: string; h: number | null; kind: string; title: string; detail?: string; txid?: string }[];
  records: { txid: string; height: number | null; kind: string; subject: string; memberId: string; status: string }[];
  overpay: { cents: number; orders: number; runs: number; fallbackRuns: number; summaryCents: number }; files: string[]; repo: string;
}
const D = JSON.parse(document.getElementById("data")!.textContent!) as Data;
const T = D.treasury;
const active = D.budgets.find((b) => b.active);
const BLOCK_SECONDS = 75;

// ---------- identity ----------
interface Identity { id: string; name: string; seed: string; demo: boolean; created: string; backedUp: boolean }
interface Sent { at: string; kind: Kind; subject: string; label: string; memo: string; uri: string }
const KEY = "shield-treasury.member.v1";
const SENT = "shield-treasury.requests.v1";
const load = <X>(k: string, d: X): X => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as X) : d;
  } catch {
    return d;
  }
};
let me: Identity | null = load<Identity | null>(KEY, null);
const saveMe = (x: Identity | null) => {
  me = x;
  if (x) localStorage.setItem(KEY, JSON.stringify(x));
  else localStorage.removeItem(KEY);
};
const sentList = () => load<Sent[]>(SENT, []);
const addSent = (s: Sent) => localStorage.setItem(SENT, JSON.stringify([s, ...sentList()].slice(0, 30)));
let myPub = "";
const refreshPub = async () => (myPub = me ? await core.publicKeyOf(core.unb64u(me.seed)) : "");
const registered = () => !!me && T.members.some((m) => m.id === me!.id && m.publicKey === myPub);

// ---------- helpers ----------
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const short = (s: string, a = 8, b = 6) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s);
const zec = (n: number) => `${Number(n.toFixed(8))}`;
const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
const exp = (t: string) => `https://testnet.zcashexplorer.app/transactions/${t}`;
const txa = (t: string, label = "View on explorer") => `<a href="${exp(t)}" target="_blank" rel="noopener" class="nowrap">${label} ↗</a>`;
const name = (id: string) => T.members.find((m) => m.id === id)?.name ?? id;
const initials = (n: string) => n.split(/[\s_-]+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase() || "?";
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
const blocksToTime = (n: number) => {
  const m = Math.round((n * BLOCK_SECONDS) / 60);
  return m < 60 ? `≈ ${m} min` : `≈ ${Math.round(m / 6) / 10} h`;
};

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  vote: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  shield: '<path d="M12 3 4 6v6c0 4.6 3.4 8.3 8 9.5 4.6-1.2 8-4.9 8-9.5V6z"/>',
  inv: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  book: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  dl: '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M16 13h2M3 10h18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
};
const ico = (k: keyof typeof I) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;

const REASONS: Record<string, string> = {
  no_approved_budget: "No budget had reached quorum yet, so nothing could be paid.",
  pending_objection_window: "Large payment: held so members could object first.",
  over_per_payment_limit: "Above the per-payment cap the members approved for this payee.",
  over_per_request_limit: "The request total is above the per-request limit.",
  over_session_limit: "Would push spending past the budget's total.",
  recipient_not_allowlisted: "This payee is not a line in the approved budget.",
  split_payment: "Looks like a split payment: with the earlier payment it goes over the per-payment cap.",
  treasury_paused: "A member had paused payments.",
  vetoed_by_members: "Vetoed: two members objected in time.",
  budget_expired: "The approved budget has expired.",
  superseded_budget: "Members approved a newer budget.",
};
const reason = (c: string) => REASONS[c] ?? c.replace(/_/g, " ");

let toastTimer = 0;
function toast(msg: string) {
  const t = document.getElementById("toast")!;
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("on"), 1800);
}
async function copy(text: string, what = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} to clipboard`);
  } catch {
    window.prompt("Copy this:", text);
  }
}
function download(name: string, text: string, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- layout ----------
const ROUTES = [
  ["home", "Treasury", "home"],
  ["vote", "Proposals", "vote"],
  ["safety", "Safety", "shield"],
  ["invoices", "Payments", "inv"],
  ["books", "Books", "book"],
] as const;

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, q] = h.split("?");
  return { path: path || "home", q: new URLSearchParams(q ?? "") };
}

function shell(body: string, current: string) {
  const tabs = ROUTES.map(([r, label, ic]) => `<a class="tab" href="#/${r}" ${current === r ? 'aria-current="page"' : ""}>${ico(ic)}<span>${label}</span></a>`).join("");
  const bottom = ROUTES.map(([r, label, ic]) => `<a href="#/${r}" ${current === r ? 'aria-current="page"' : ""}>${ico(ic)}${label}</a>`).join("");
  const who = me
    ? `<a class="who" href="#/me" ${current === "me" ? 'aria-current="page"' : ""}><span class="av">${esc(initials(me.name))}</span><span class="nm">${esc(me.name)}${me.demo ? " · demo" : ""}</span></a>`
    : `<a class="btn primary" href="#/me">${ico("key")}Join as member</a>`;
  const logo = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5 20 6v6c0 4.6-3.4 8.3-8 9.5C7.4 20.3 4 16.6 4 12V6l8-3.5Z" stroke="#F4B728" stroke-width="1.6"/><path d="M9 9h6l-6 6h6M12 7.5V9M12 15v1.5" stroke="#F4B728" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<header class="top"><div class="wrap"><a class="brand" href="#/home">${logo}<span>Shield Treasury<small>${esc(T.name)}</small></span></a><nav class="tabs" aria-label="Sections">${tabs}</nav>${who}</div></header>
<div class="ribbon"><div class="wrap"><span><span class="dot"></span>&nbsp; Snapshot of the recorded Zcash testnet run at block ${D.tip.toLocaleString("en")}, not live. The app never holds funds or the treasury's keys: you sign requests and send them from your own wallet.</span><a class="nowrap" href="audit.html">Audit report →</a></div></div>
<main class="wrap" id="main">${body}</main>
<nav class="bottom" aria-label="Sections">${bottom}</nav>`;
}

const statusPill = () =>
  D.paused
    ? `<span class="pill bad"><i></i>Paused by ${esc(name(D.paused.memberId))}</span>`
    : active
      ? `<span class="pill ok"><i></i>Active · budget v${active.budget.version ?? 1}</span>`
      : `<span class="pill warn"><i></i>No approved budget</span>`;

// ---------- pages ----------
function pageHome() {
  const cap = active ? Number(active.budget.totalCap) : 0;
  const paid = D.invoices.filter((i) => i.status === "paid").length;
  const blocked = D.invoices.length - paid;
  const held = D.invoices.filter((i) => i.held);
  const lines = active
    ? active.budget.lines
        .map((l) => {
          const s = active.spentByLine[l.id] ?? 0;
          return `<div class="line"><div class="lhead"><div><div>${esc(l.payee)}</div><div class="small dim">${esc(l.id)} · up to ${esc(l.maxPerPayment)} TAZ per payment</div></div><div class="lnum"><b>${zec(s)}</b> / ${esc(l.total)} TAZ</div></div><div class="bar"><span style="width:${pct(s, Number(l.total))}%"></span></div></div>`;
        })
        .join("")
    : `<div class="empty">No budget is approved yet. Nothing can be paid until members vote one in.</div>`;
  const heldHtml = held.length
    ? held
        .map((i) => {
          const left = (i.held!.end - D.tip);
          const vetoes = T.objection?.vetoes ?? 2;
          const outcome = i.status === "paid" ? `<span class="pill ok"><i></i>Paid after window</span>` : i.codes.includes("vetoed_by_members") ? `<span class="pill bad"><i></i>Vetoed</span>` : `<span class="pill"><i></i>Not paid</span>`;
          return `<div class="line"><div class="lhead"><div><div>${esc(i.id)} · ${esc(i.amount)} TAZ to ${esc(i.payee)}</div><div class="small dim">${left > 0 ? `${left} blocks left (${blocksToTime(left)})` : `Objection window closed at block ${i.held!.end.toLocaleString("en")}`} · ${i.objections.length}/${vetoes} objections</div></div>${left > 0 ? `<a class="btn danger" href="#/safety?object=${i.hash}">Object</a>` : outcome}</div></div>`;
        })
        .join("")
    : `<div class="empty">No large payments waiting. Payments of ${esc(T.objection?.atLeast ?? "")} TAZ or more wait here so members can object.</div>`;
  const act = D.activity.slice(0, 7).map(actItem).join("");
  return `<div class="ph"><div><div class="row" style="margin-bottom:8px">${statusPill()}<span class="pill">${T.members.length} members · quorum ${T.quorum}</span></div><h1>${esc(T.name)}</h1><p class="lede">${active ? `${esc(active.budget.title)}.` : "Waiting for a budget."} The AI treasurer can only pay what this budget allows.</p></div>
<a class="btn primary" href="#/vote">${ico("vote")}Vote on proposals</a></div>
<div class="grid g4">
<div class="card kpi"><div class="v">${zec(D.spent)} <small>/ ${cap} TAZ</small></div><div class="l">Spent of the approved budget</div><div class="bar"><span style="width:${pct(D.spent, cap)}%"></span></div></div>
<div class="card kpi"><div class="v">${paid} <small>paid</small> · ${blocked} <small>blocked</small></div><div class="l">Invoices the AI treasurer tried</div></div>
<div class="card kpi"><div class="v">${D.paused ? "Paused" : "Running"}</div><div class="l">${D.paused ? `until block ${D.paused.expiresAt}` : `Any member can pause for ${T.pause.blocks} blocks`}</div></div>
<div class="card kpi"><div class="v">$${(D.overpay.cents / 100).toFixed(4)}</div><div class="l">AI cost via Overpay · ${D.overpay.orders} orders</div></div>
</div>
<div class="split" style="margin-top:16px">
<div><section style="margin-top:0"><div class="card"><div class="row between" style="margin-bottom:12px"><h2>Budget lines</h2>${active ? `<span class="small dim">expires ${fmtDate(active.budget.validUntil)}</span>` : ""}</div>${lines}</div></section>
<section><div class="card"><div class="row between" style="margin-bottom:12px"><h2>Large payments held for objections</h2><span class="small dim">window ${T.objection?.windowBlocks ?? "-"} blocks</span></div>${heldHtml}</div></section></div>
<section style="margin-top:0"><div class="card"><div class="row between" style="margin-bottom:10px"><h2>Recent activity</h2><a class="small" href="#/activity">See all</a></div><ul class="tl">${act || `<li><div></div><div class="empty">Nothing yet.</div></li>`}</ul></div></section>
</div>`;
}

function actItem(a: Data["activity"][number]) {
  const map: Record<string, [string, keyof typeof I]> = { yes: ["ok", "check"], no: ["bad", "x"], forged: ["bad", "warn"], freeze: ["warn", "pause"], lift: ["gold", "bolt"], confirm: ["warn", "pause"], object: ["bad", "flag"], paid: ["ok", "wallet"], denied: ["bad", "x"] };
  const [c, i] = map[a.kind] ?? ["", "info"];
  return `<li><span class="ic ${c}">${ico(i)}</span><div><div class="tt">${esc(a.title)}</div>${a.detail ? `<div class="td">${esc(a.kind === "denied" ? a.detail.split(", ").map(reason).join(" ") : a.detail)}</div>` : ""}${a.txid ? `<div class="td">${txa(a.txid, `tx ${a.txid.slice(0, 8)}`)}</div>` : ""}</div><div class="tm">${a.h ? `#${a.h.toLocaleString("en")}<br>` : ""}${fmtTime(a.t)}</div></li>`;
}

function pageActivity() {
  return `<div class="ph"><div><h1>Activity</h1><p class="lede">Everything the treasury did in the recorded run, newest first: ballots and safety memos read with the viewing key, and every payment the guard allowed or blocked.</p></div></div><div class="card"><ul class="tl">${D.activity.map(actItem).join("")}</ul></div>`;
}

function voterChips(b: BudgetRow) {
  return T.members
    .map((m) => {
      const v = b.voters[m.id];
      return `<span class="chip ${v ?? "wait"}"><span class="av">${esc(initials(m.name))}</span>${esc(m.name)} · ${v ? v.toUpperCase() : "not voted"}</span>`;
    })
    .join("");
}

function changes(b: Budget, base?: Budget) {
  if (!base) return b.lines.map((l) => `<li>${esc(l.payee)} (${esc(l.id)}): up to <b>${esc(l.total)} TAZ</b> in total, at most ${esc(l.maxPerPayment)} per payment</li>`).join("");
  const out: string[] = [];
  for (const l of b.lines) {
    const o = base.lines.find((x) => x.id === l.id);
    if (!o) out.push(`<li>New payee <b>${esc(l.payee)}</b>: up to ${esc(l.total)} TAZ</li>`);
    else {
      if (o.total !== l.total) out.push(`<li>${esc(l.payee)} total: ${esc(o.total)} → <b>${esc(l.total)} TAZ</b></li>`);
      if (o.maxPerPayment !== l.maxPerPayment) out.push(`<li>${esc(l.payee)} per payment: ${esc(o.maxPerPayment)} → <b>${esc(l.maxPerPayment)} TAZ</b></li>`);
      if (o.address !== l.address) out.push(`<li>${esc(l.payee)} <b>payout address changes</b></li>`);
    }
  }
  for (const o of base.lines) if (!b.lines.find((x) => x.id === o.id)) out.push(`<li>Removes <b>${esc(o.payee)}</b></li>`);
  if (b.totalCap !== base.totalCap) out.push(`<li>Total cap: ${esc(base.totalCap)} → <b>${esc(b.totalCap)} TAZ</b></li>`);
  if (b.validUntil !== base.validUntil) out.push(`<li>Expiry: ${fmtDate(base.validUntil)} → <b>${fmtDate(b.validUntil)}</b></li>`);
  return out.join("") || "<li>No changes to payees or caps.</li>";
}

function pageVote() {
  const cards = [...D.budgets]
    .sort((a, b) => (b.budget.version ?? 1) - (a.budget.version ?? 1))
    .map((b) => {
      const base = D.budgets.find((x) => x.hash === b.budget.supersedes)?.budget ?? (b.active ? undefined : active?.budget);
      const st = b.active ? `<span class="pill ok"><i></i>Approved · in force</span>` : b.approved ? `<span class="pill"><i></i>Approved · superseded</span>` : `<span class="pill gold"><i></i>Open for votes</span>`;
      const mine = me ? b.voters[me.id] : undefined;
      const need = Math.max(0, T.quorum - b.yes - b.no);
      return `<div class="card"><div class="row between" style="align-items:flex-start"><div style="min-width:0"><div class="row" style="margin-bottom:6px">${st}<span class="pill">v${b.budget.version ?? 1}</span></div><h2>${esc(b.budget.title)}</h2><div class="small dim">${b.active ? "What members approved" : base ? "What changes compared with the budget in force" : "Lines"}</div></div><div class="lnum"><b>${b.yes}</b> yes · <b>${b.no}</b> no${b.approved ? "" : `<br><span class="small">${need ? `${need} more ballot${need > 1 ? "s" : ""} for quorum` : "quorum reached"}</span>`}</div></div>
<ul style="margin:10px 0 12px;padding-left:20px">${changes(b.budget, b.active ? undefined : base)}</ul>
<div class="chips" style="margin-bottom:14px">${voterChips(b)}</div>
<div class="row between"><button class="btn ghost small" data-act="details" data-h="${b.hash}">Budget hash ${b.hash.slice(0, 16)}… · details</button>
${b.active ? `<span class="small dim">Approved at block ${b.approvedAt?.toLocaleString("en") ?? "?"}${mine ? ` · you voted ${mine.toUpperCase()}` : ""}</span>` : `<div class="row"><button class="btn danger" data-act="vote" data-choice="no" data-h="${b.hash}">${ico("x")}Vote no</button><button class="btn good" data-act="vote" data-choice="yes" data-h="${b.hash}">${ico("check")}Vote yes</button></div>`}</div></div>`;
    })
    .join("");
  return `<div class="ph"><div><h1>Proposals</h1><p class="lede">A budget becomes spendable when ${T.quorum} members have voted and at least ${T.yesThreshold} said yes (and yes outnumbers no). Your ballot signs the exact budget hash: change one byte of the budget and the vote no longer counts for it.</p></div><a class="btn" href="#/propose">${ico("plus")}New proposal</a></div>${cards}`;
}

// ---------- proposal form ----------
let draft: Budget | null = null;
function emptyLine(): BudgetLine {
  return { id: "", payee: "", address: "", maxPerPayment: "", total: "" };
}
function initDraft(q: URLSearchParams) {
  const shared = q.get("b");
  if (shared) {
    try {
      draft = JSON.parse(new TextDecoder().decode(core.unb64u(shared))) as Budget;
      return;
    } catch {
      toast("The shared proposal link is damaged");
    }
  }
  if (draft) return;
  const base = active?.budget ?? D.budgets[0]?.budget;
  const maxV = Math.max(...D.budgets.map((b) => b.budget.version ?? 1), 0);
  draft = base
    ? { ...JSON.parse(JSON.stringify(base)), id: `${base.id.replace(/-v\d+$/, "")}-v${maxV + 1}`.slice(0, 64), version: maxV + 1, supersedes: active?.hash, title: "" }
    : { treasury: T.id, id: "budget-1", version: 1, title: "", lines: [emptyLine()], totalCap: "", validUntil: "", inferenceCapCents: 10 };
}
function pageDraft(q: URLSearchParams) {
  initDraft(q);
  const b = draft!;
  const lineRows = b.lines
    .map(
      (l, i) => `<div class="lf" data-i="${i}">
<div><label class="f" for="lid${i}">Line id</label><input class="in" id="lid${i}" data-f="id" value="${esc(l.id)}" placeholder="catering"></div>
<div><label class="f" for="lpy${i}">Payee</label><input class="in" id="lpy${i}" data-f="payee" value="${esc(l.payee)}" placeholder="Campus Coffee"></div>
<div class="wide"><label class="f" for="lad${i}">Payee address (testnet)</label><input class="in mono" id="lad${i}" data-f="address" value="${esc(l.address)}" placeholder="utest1…" spellcheck="false"></div>
<div><label class="f" for="lmx${i}">Max / payment</label><input class="in" id="lmx${i}" data-f="maxPerPayment" value="${esc(l.maxPerPayment)}" inputmode="decimal" placeholder="0.003"></div>
<div><label class="f" for="ltt${i}">Line total</label><input class="in" id="ltt${i}" data-f="total" value="${esc(l.total)}" inputmode="decimal" placeholder="0.005"></div>
<div><button class="btn ghost" data-act="rmline" data-i="${i}" aria-label="Remove line ${i + 1}" ${b.lines.length < 2 ? "disabled" : ""}>${ico("x")}</button></div></div>`,
    )
    .join("");
  return `<div class="ph"><div><a class="small" href="#/vote">← Proposals</a><h1 style="margin-top:6px">New budget proposal</h1><p class="lede">Write the budget in plain terms. The app turns it into canonical JSON and its budget hash, the exact thing members sign. Share the link with members and send the file to the treasurer, who publishes it for voting.</p></div></div>
<div class="split"><div class="card" id="draftform">
<div class="field"><label class="f" for="dt">Title</label><input class="in" id="dt" data-g="title" value="${esc(b.title)}" placeholder="Spring tournament: venue + prizes"></div>
<div class="grid g3" style="margin-top:12px"><div><label class="f" for="did">Budget id</label><input class="in" id="did" data-g="id" value="${esc(b.id)}"></div><div><label class="f" for="dcap">Total cap (TAZ)</label><input class="in" id="dcap" data-g="totalCap" value="${esc(b.totalCap)}" inputmode="decimal"></div><div><label class="f" for="dexp">Expires</label><input class="in" type="date" id="dexp" data-g="validUntil" value="${esc(b.validUntil.slice(0, 10))}"></div></div>
<hr class="sep"><div class="row between"><h2>Lines</h2><button class="btn" data-act="addline">${ico("plus")}Add line</button></div>
<div class="lines-form">${lineRows}</div></div>
<div class="card" id="draftout"></div></div>`;
}
function readDraft() {
  const b = draft!;
  document.querySelectorAll<HTMLInputElement>("#draftform [data-g]").forEach((el) => {
    const k = el.dataset.g as "title" | "id" | "totalCap" | "validUntil";
    (b as any)[k] = k === "validUntil" ? (el.value ? `${el.value}T00:00:00Z` : "") : el.value.trim() === "" && k !== "title" ? "" : k === "title" ? el.value : el.value.trim();
  });
  document.querySelectorAll<HTMLElement>("#draftform .lf").forEach((row) => {
    const l = b.lines[Number(row.dataset.i)];
    row.querySelectorAll<HTMLInputElement>("[data-f]").forEach((el) => ((l as any)[el.dataset.f!] = el.value.trim()));
  });
}
function renderDraftOut() {
  const box = document.getElementById("draftout");
  if (!box || !draft) return;
  const b: Budget = { ...draft, treasury: T.id };
  const probs = core.budgetProblems(b);
  const hash = core.budgetHash(b);
  const json = JSON.stringify(b, null, 2);
  box.innerHTML = `<h2>Ready to share</h2><p class="sub">${probs.length ? "Fix these first:" : "Valid. Members will vote on this exact hash."}</p>
${probs.length ? `<ul class="err" style="padding-left:18px;margin:0 0 12px">${probs.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
<div class="kv"><span>Budget hash</span><b class="mono">${hash.slice(0, 16)}…${hash.slice(-6)}</b></div>
<div class="kv"><span>Ballot memo subject</span><b class="mono">${hash.slice(0, 16)}</b></div>
<div class="kv"><span>Treasury</span><b>${esc(T.id)}</b></div>
<div class="stack" style="margin-top:14px"><button class="btn primary block" data-act="sharedraft" ${probs.length ? "disabled" : ""}>${ico("copy")}Copy share link</button><button class="btn block" data-act="dldraft" ${probs.length ? "disabled" : ""}>${ico("dl")}Download budget JSON</button><button class="btn ghost block" data-act="copyhash">${ico("copy")}Copy full hash</button></div>
<details style="margin-top:14px"><summary>Canonical JSON</summary><pre class="memo" style="max-height:260px;overflow:auto;white-space:pre-wrap">${esc(core.canonicalJson(b))}</pre></details>
<p class="hint">Next: the treasurer adds the file to <span class="mono">treasury/</span> so the tally can match ballots to it. Until then, ballots for it are reported as <span class="mono">unknown_subject</span>.</p>`;
  (box as any)._json = json;
  (box as any)._hash = hash;
  (box as any)._b = b;
}

// ---------- safety ----------
function pageSafety(q: URLSearchParams) {
  const p = D.paused;
  const last = D.pauses[D.pauses.length - 1];
  const pauseState = p
    ? `<div class="notice warn">${ico("pause")}<div><b>Payments are paused</b> by ${esc(name(p.memberId))} (“${esc(p.reason.replace(/-/g, " "))}”). Ends by itself at block ${p.expiresAt.toLocaleString("en")} unless ${T.quorum} members confirm it.</div></div>
<div class="row" style="margin-top:12px"><button class="btn" data-act="sign" data-kind="confirm" data-subject="${p.txid}">Keep it paused</button><button class="btn" data-act="sign" data-kind="lift" data-subject="${p.txid}">Lift the pause</button></div>`
    : `<div class="notice">${ico("check")}<div><b>Payments are running.</b>${last ? ` Last pause: ${esc(name(last.memberId))} at block ${last.height.toLocaleString("en")} (“${esc(last.reason.replace(/-/g, " "))}”), ${last.lifted ? `lifted by ${last.lifts.map(name).join(", ")}` : last.confirmed ? "confirmed" : "expired"}.` : ""}</div></div>`;
  const pre = q.get("object");
  const inv = D.invoices.filter((i) => i.held);
  const objRows = inv.length
    ? inv
        .map((i) => {
          const left = i.held!.end - D.tip;
          const open = left > 0;
          return `<div class="line" ${pre === i.hash ? 'style="outline:1px solid var(--gold);outline-offset:6px;border-radius:6px"' : ""}><div class="lhead"><div style="min-width:0"><div>${esc(i.id)} · <b style="font-weight:500">${esc(i.amount)} TAZ</b> to ${esc(i.payee)}</div><div class="small dim">${open ? `${left} blocks left · ${blocksToTime(left)}` : `Window closed at block ${i.held!.end.toLocaleString("en")} · ${i.status === "paid" ? "paid" : i.codes.includes("vetoed_by_members") ? "vetoed" : "not paid"}`} · objections: ${i.objections.length ? i.objections.map((o) => esc(name(o.member))).join(", ") : "none"} (${i.objections.length}/${T.objection?.vetoes ?? 2})</div></div>
${open ? `<button class="btn danger" data-act="sign" data-kind="object" data-subject="${i.hash}" data-label="${esc(i.id)}">${ico("flag")}Object</button>` : `<button class="btn ghost small" data-act="sign" data-kind="object" data-subject="${i.hash}" data-label="${esc(i.id)}" data-closed="1">Try the flow</button>`}</div></div>`;
        })
        .join("")
    : `<div class="empty">No large payment is waiting. When the AI treasurer queues one at or above ${esc(T.objection?.atLeast ?? "")} TAZ, it shows up here with a countdown.</div>`;
  return `<div class="ph"><div><h1>Safety</h1><p class="lede">Two brakes any member can pull with one signed memo. Neither moves money: they stop the AI treasurer from paying.</p></div>${statusPill()}</div>
<div class="grid g2">
<div class="card"><div class="row" style="margin-bottom:8px"><span class="ic warn">${ico("pause")}</span><h2>Pause all payments</h2></div>
<p class="sub">Your pause stops every payment at once. It ends by itself after ${T.pause.blocks} blocks (${blocksToTime(T.pause.blocks)}) unless ${T.quorum} members confirm it; ${T.quorum} members can also lift it early. Each member gets one pause per budget, so no one can hold the club hostage.</p>
${pauseState}
${p ? "" : `<hr class="sep"><div class="field"><label class="f" for="preason">Reason (members see it)</label><input class="in" id="preason" maxlength="60" placeholder="Vendor invoice looks wrong"><div class="hint">Sent as <span class="mono" id="pslug">a-short-slug</span></div></div><button class="btn primary block" style="margin-top:12px" data-act="pause">${ico("pause")}Pause payments</button>`}
</div>
<div class="card"><div class="row" style="margin-bottom:8px"><span class="ic bad">${ico("flag")}</span><h2>Object to a large payment</h2></div>
<p class="sub">Payments of ${esc(T.objection?.atLeast ?? "")} TAZ or more wait ${T.objection?.windowBlocks ?? "-"} blocks. If ${T.objection?.vetoes ?? 2} members object inside the window, that payment is cancelled. Your objection names the exact invoice hash.</p>
${objRows}</div></div>`;
}

// ---------- invoices ----------
function pageInvoices() {
  const cards = D.invoices
    .map((i) => {
      const ok = i.status === "paid";
      const why = ok ? (i.held ? "Within the budget; waited out the objection window with no veto." : "Within the budget line and its per-payment cap.") : i.codes.map(reason).join(" ");
      const ai =
        i.overpayRuns > 0
          ? `AI cost $${(i.costCents / 100).toFixed(5)} via Overpay (${i.overpayOrders} orders${i.model ? `, ${esc(i.model.split("/").pop())}` : ""})`
          : "";
      const fb = i.fallbackRuns ? `${i.fallbackRuns} run${i.fallbackRuns > 1 ? "s" : ""} on the logged fallback (Overpay was unavailable), $0 recorded` : "";
      return `<div class="card"><div class="inv"><div style="min-width:0"><div class="row" style="margin-bottom:6px"><span class="pill ${ok ? "ok" : "bad"}"><i></i>${ok ? "Allowed · paid" : "Denied"}</span><span class="small dim">${esc(i.id)} · ${i.attempts.length} attempt${i.attempts.length > 1 ? "s" : ""}</span></div><h3>${esc(i.payee)}${i.line ? ` <span class="small dim">· ${esc(i.line)} line</span>` : ""}</h3><div class="dim" style="font-size:14px;margin-top:4px">${esc(why)}</div></div><div class="amt">${esc(i.amount)} <span class="small dim">TAZ</span></div></div>
<div class="foot">${i.txid ? `<span>${txa(i.txid, `Payout tx ${i.txid.slice(0, 8)}`)}</span>` : ""}${ai ? `<span>${ai}</span>` : ""}${fb ? `<span>${fb}</span>` : ""}${i.objections.length ? `<span>Objections: ${i.objections.map((o) => esc(name(o.member))).join(", ")}</span>` : ""}</div></div>`;
    })
    .join("");
  return `<div class="ph"><div><h1>Payments</h1><p class="lede">What the AI treasurer tried to pay and what the Shield guard decided, checked against the approved budget before the wallet built anything.</p></div></div>
<div class="notice gold" style="margin-bottom:14px">${ico("bolt")}<div><b>AI treasurer cost:</b> $${(D.overpay.cents / 100).toFixed(4)} across ${D.overpay.runs} runs paid through Overpay (${D.overpay.orders} orders). The first batch hit an Overpay outage: ${D.overpay.fallbackRuns} runs used the logged direct fallback and are shown at $0, not hidden.</div></div>
${cards || `<div class="card empty">No invoices yet.</div>`}`;
}

// ---------- books ----------
function pageBooks() {
  const files = D.files.map((f) => `<a class="btn ${f.endsWith(".pdf") ? "primary" : ""}" href="${f}" download>${ico("dl")}${f.endsWith(".pdf") ? "PDF" : "CSV"} · ${esc(f)}</a>`).join("") || `<span class="dim">Not generated yet.</span>`;
  return `<div class="ph"><div><h1>Books</h1><p class="lede">The books are generated from a view-only wallet. Members hold the treasury's viewing key: it reads every incoming and outgoing payment and memo, but cannot spend.</p></div></div>
<div class="grid g2"><div class="card"><h2>Download</h2><p class="sub">Every payment, ballot and safety memo, with txids you can check on the explorer.</p><div class="row">${files}</div></div>
<div class="card"><h2>How a member audits</h2><ol class="steps" style="margin-top:10px"><li>Import the treasury's viewing key (UFVK) into a wallet that supports view-only accounts.</li><li>Compare the received memos with the ballots shown under Proposals: each one is signed by a registered member key.</li><li>Compare outgoing payments with the budget lines: nothing goes to an address outside the approved budget.</li></ol><p class="hint">The public chain sees only shielded transactions. Viewing-key holders (the members) can see who voted how.</p></div></div>
<section><div class="card"><div class="row between"><div><h2>Full audit report</h2><p class="sub" style="margin:0">Policy compiled from the budget hash, every ballot and memo, the governance timeline and Overpay evidence.</p></div><a class="btn" href="audit.html">${ico("ext")}Open report</a></div></div></section>
<section><div class="card"><h2>Treasury</h2><div class="kv"><span>Shielded address (testnet)</span><b class="mono">${short(T.address, 14, 10)}</b></div><div class="kv"><span>Members</span><b>${T.members.map((m) => esc(m.name)).join(", ")}</b></div><div class="kv"><span>Approval rule</span><b>${T.quorum} ballots, ${T.yesThreshold}+ yes</b></div><div class="kv"><span>Code</span><b><a href="${D.repo}" target="_blank" rel="noopener">GitHub ↗</a></b></div></div></section>`;
}

// ---------- member ----------
function pageMe() {
  if (!me) {
    const demo = T.members.map((m) => `<button class="btn" data-act="demo" data-id="${m.id}"><span class="av">${esc(initials(m.name))}</span>${esc(m.name)}</button>`).join("");
    return `<div class="ph"><div><h1>Join as member</h1><p class="lede">Your member key signs your votes and safety memos. It is created and kept in this browser; the app never sends it anywhere. You send your public key to the treasurer once, so the treasury can recognise your ballots.</p></div></div>
<div class="choice">
<button class="opt" data-act="newkey"><span class="ic gold">${ico("key")}</span><h3>Create a member key</h3><p>New ed25519 key, generated on this device.</p></button>
<label class="opt" for="pemfile"><span class="ic">${ico("upload")}</span><h3>Import my key file</h3><p>The <span class="mono">.pem</span> from <span class="mono">npm run treasury -- init</span> or a backup from this app.</p><input type="file" id="pemfile" accept=".pem,.txt,application/x-pem-file" hidden></label>
<div class="opt" style="cursor:default"><span class="ic">${ico("user")}</span><h3>Demo mode</h3><p style="margin-bottom:10px">Try the app as a club member with a throwaway key.</p><div class="row">${demo}</div></div>
</div>
<div class="card" id="newform" hidden style="margin-top:14px"><h2>Your details</h2><p class="sub">Your member id appears in every memo you sign. Lowercase letters, digits, - and _.</p>
<div class="grid g2"><div><label class="f" for="nname">Name</label><input class="in" id="nname" placeholder="Dana"></div><div><label class="f" for="nid">Member id</label><input class="in mono" id="nid" placeholder="dana"></div></div>
<div class="err" id="nerr" style="margin-top:8px"></div><button class="btn primary" style="margin-top:12px" data-act="create">${ico("key")}Create key</button></div>`;
  }
  const reg = registered();
  const sent = sentList();
  const regNote = me.demo
    ? `<div class="notice warn">${ico("warn")}<div><b>Demo key.</b> This is a throwaway key, not ${esc(me.name)}'s registered key (that one stays on their device). Everything works end to end, but the treasury would report these memos as <span class="mono">bad_signature</span> and never count them.</div></div>`
    : reg
      ? `<div class="notice">${ico("check")}<div><b>Registered.</b> Your public key is in the treasury config, so your signed memos count.</div></div>`
      : `<div class="notice gold">${ico("info")}<div><b>Next step: send your public key to the treasurer.</b> Until it is added to <span class="mono">treasury.json</span>, the tally reports your memos as <span class="mono">unknown_member</span>.</div></div>`;
  const entry = JSON.stringify({ id: me.id, name: me.name, publicKey: myPub });
  return `<div class="ph"><div class="row"><span class="av lg">${esc(initials(me.name))}</span><div><h1>${esc(me.name)}</h1><div class="dim mono small">member id: ${esc(me.id)}</div></div></div><button class="btn ghost" data-act="forget">Remove key from this browser</button></div>
${regNote}
<div class="grid g2" style="margin-top:14px">
<div class="card"><h2>Public key</h2><p class="sub">Safe to share. The treasurer adds this line to the members list.</p><div class="copyline"><code>${esc(entry)}</code><button class="btn" data-act="copytext" data-text="${esc(entry)}">${ico("copy")}Copy</button></div></div>
<div class="card"><h2>Backup</h2><p class="sub">${me.backedUp ? "You downloaded a backup. Keep it somewhere safe." : "Not backed up yet. If you clear this browser, the key is gone."}</p>
<div class="notice warn" style="margin-bottom:12px">${ico("warn")}<div>The private key sits unencrypted in this browser's storage. Anyone with access to this browser profile can sign as you. Use a device you trust.</div></div>
<button class="btn ${me.backedUp ? "" : "primary"}" data-act="backup">${ico("dl")}Download key file (.pem)</button></div></div>
<section><div class="card"><h2>Requests you signed</h2><p class="sub">Kept only in this browser. A request does nothing until you send it from your wallet.</p>
${sent.length ? `<ul class="tl">${sent.map((s, n) => `<li><span class="ic gold">${ico(s.kind === "yes" ? "check" : s.kind === "no" ? "x" : s.kind === "object" ? "flag" : "pause")}</span><div><div class="tt">${esc(s.label)}</div><div class="td mono">${esc(short(s.memo, 30, 8))}</div></div><div class="tm"><button class="btn ghost small" data-act="reopen" data-n="${n}">Show QR</button></div></li>`).join("")}</ul>` : `<div class="empty">Nothing yet. Vote on a proposal or use a safety action.</div>`}</div></section>`;
}

// ---------- sign + request sheet ----------
function qrSvg(text: string) {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 4} ${n + 4}" role="img" aria-label="QR code of the payment request" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

function openSheet(html: string) {
  closeSheet();
  const s = document.createElement("div");
  s.className = "scrim";
  s.id = "scrim";
  s.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="shtitle">${html}</div>`;
  s.addEventListener("click", (e) => e.target === s && closeSheet());
  document.body.appendChild(s);
  (s.querySelector("[data-act=close]") as HTMLElement | null)?.focus();
}
function closeSheet() {
  document.getElementById("scrim")?.remove();
}

const KIND_TEXT: Record<Kind, [string, string]> = {
  yes: ["Send your YES vote", "counts toward approving this budget"],
  no: ["Send your NO vote", "counts against this budget"],
  freeze: ["Pause all payments", "stops every payment"],
  confirm: ["Keep the pause", "helps make the pause indefinite"],
  lift: ["Lift the pause", "helps end the pause early"],
  object: ["Object to this payment", "counts toward cancelling it"],
};

function showRequest(s: Sent, extra = "") {
  const [title, effect] = KIND_TEXT[s.kind];
  const bytes = new TextEncoder().encode(s.memo).length;
  openSheet(`<div class="sh"><div><h2 id="shtitle">${title}</h2><div class="small dim">${esc(s.label)}</div></div><button class="btn ghost" data-act="close" aria-label="Close">${ico("x")}</button></div>
${extra}
<div class="qrwrap"><div><div class="qr">${qrSvg(s.uri)}</div><div class="small dim" style="text-align:center;margin-top:8px">Scan with Zashi, Zingo or Zkool</div></div>
<div style="min-width:0"><ol class="steps"><li>Open your Zcash wallet on <b style="font-weight:500">testnet</b> and scan the code, or tap “Open in wallet”.</li><li>Check: ${core.MEMO_PAYMENT_ZEC} TAZ to the treasury, with the memo below. Do not edit the memo, or the signature breaks.</li><li>Send. Once the transaction is mined, the treasury reads the memo with its viewing key; it ${effect}.</li></ol>
<div class="row" style="margin:6px 0 14px"><a class="btn primary" href="${esc(s.uri)}">${ico("wallet")}Open in wallet</a><button class="btn" data-act="copytext" data-text="${esc(s.uri)}" data-what="Payment request copied">${ico("copy")}Copy request</button><button class="btn ghost" data-act="copytext" data-text="${esc(s.memo)}" data-what="Memo copied">Copy memo</button></div>
<div class="memo">${esc(s.memo)}</div><div class="hint">${bytes} of ${core.MEMO_MAX_BYTES} memo bytes · signed with your ed25519 key · sent to ${esc(short(T.address, 12, 8))}</div></div></div>
<hr class="sep"><p class="small dim" style="margin:0">This app does not send anything and never sees your wallet. Shielded payments hide the sender, so the signature is what proves the memo is yours.</p>`);
}

async function signAndShow(kind: Kind, fullSubject: string, label: string, extra = "") {
  if (!me) {
    toast("Join as a member first");
    location.hash = "#/me";
    return;
  }
  try {
    const s = await core.signMemo(core.unb64u(me.seed), T.id, kind, fullSubject, me.id);
    const sent: Sent = { at: new Date().toISOString(), kind, subject: s.subject, label, memo: s.memo, uri: core.paymentRequest(T.address, s.memo) };
    addSent(sent);
    const warn = me.demo
      ? `<div class="notice warn" style="margin-bottom:14px">${ico("warn")}<div><b>Demo key:</b> the treasury would reject this memo (bad_signature). The flow is real; the key is not ${esc(me.name)}'s.</div></div>`
      : !registered()
        ? `<div class="notice gold" style="margin-bottom:14px">${ico("info")}<div>Your key is not registered yet; the treasury will report this memo as unknown_member until the treasurer adds it.</div></div>`
        : "";
    showRequest(sent, extra + warn);
  } catch (e) {
    toast((e as Error).message);
  }
}

// ---------- render + events ----------
async function render() {
  await refreshPub();
  const { path, q } = route();
  const pages: Record<string, () => string> = { home: pageHome, vote: pageVote, propose: () => pageDraft(q), safety: () => pageSafety(q), invoices: pageInvoices, books: pageBooks, me: pageMe, activity: pageActivity };
  const page = pages[path] ?? pageHome;
  const cur = path === "propose" ? "vote" : path === "activity" ? "home" : path;
  document.getElementById("app")!.innerHTML = shell(page(), cur);
  document.title = `${({ home: "Treasury", vote: "Proposals", propose: "New proposal", safety: "Safety", invoices: "Payments", books: "Books", me: "Member", activity: "Activity" } as Record<string, string>)[path] ?? "Treasury"} · Shield Treasury`;
  if (path === "propose") renderDraftOut();
  if (path === "safety" && q.get("object")) document.querySelector(`[data-subject="${q.get("object")}"]`)?.scrollIntoView({ block: "center" });
  const pf = document.getElementById("pemfile") as HTMLInputElement | null;
  pf?.addEventListener("change", async () => {
    const f = pf.files?.[0];
    if (!f) return;
    try {
      const seed = core.pemToSeed(await f.text());
      const pub = await core.publicKeyOf(seed);
      const known = T.members.find((m) => m.publicKey === pub);
      const id = known?.id ?? (f.name.replace(/\.pem$/i, "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32) || "member");
      saveMe({ id, name: known?.name ?? id, seed: core.b64u(seed), demo: false, created: new Date().toISOString(), backedUp: true });
      toast(known ? `Welcome back, ${known.name}: key matches the registered one` : "Key imported");
      render();
    } catch (e) {
      toast((e as Error).message);
    }
  });
  window.scrollTo({ top: 0 });
}

document.addEventListener("input", (e) => {
  const t = e.target as HTMLElement;
  if (t.id === "preason") document.getElementById("pslug")!.textContent = core.slugify((t as HTMLInputElement).value) || "a-short-slug";
  if (t.closest("#draftform")) {
    readDraft();
    renderDraftOut();
  }
  if (t.id === "nname") {
    const idEl = document.getElementById("nid") as HTMLInputElement;
    if (!idEl.dataset.touched) idEl.value = core.slugify((t as HTMLInputElement).value).replace(/-/g, "_").slice(0, 32);
  }
  if (t.id === "nid") t.dataset.touched = "1";
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeSheet();
});

document.addEventListener("click", async (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  if (act === "close") return closeSheet();
  if (act === "copytext") return copy(el.dataset.text!, el.dataset.what ?? "Copied");
  if (act === "vote") {
    const b = D.budgets.find((x) => x.hash === el.dataset.h)!;
    const ch = el.dataset.choice as "yes" | "no";
    return signAndShow(ch, b.hash, `${ch.toUpperCase()} on budget v${b.budget.version ?? 1}: ${b.budget.title}`);
  }
  if (act === "details") {
    const b = D.budgets.find((x) => x.hash === el.dataset.h)!;
    return openSheet(`<div class="sh"><div><h2 id="shtitle">Budget v${b.budget.version ?? 1}</h2><div class="small dim">${esc(b.budget.title)}</div></div><button class="btn ghost" data-act="close" aria-label="Close">${ico("x")}</button></div>
<div class="kv"><span>Budget hash</span><b class="mono">${short(b.hash, 16, 8)}</b></div><div class="kv"><span>Total cap</span><b>${esc(b.budget.totalCap)} TAZ</b></div><div class="kv"><span>Expires</span><b>${fmtDate(b.budget.validUntil)}</b></div><div class="kv"><span>AI inference cap</span><b>${b.budget.inferenceCapCents}¢</b></div>
${b.budget.lines.map((l) => `<div class="kv"><span>${esc(l.payee)} · ${esc(l.maxPerPayment)}/payment, ${esc(l.total)} total</span><b class="mono">${short(l.address, 10, 6)}</b></div>`).join("")}
<div class="row" style="margin-top:14px"><button class="btn" data-act="copytext" data-text="${b.hash}">${ico("copy")}Copy hash</button><button class="btn ghost" data-act="dlbudget" data-h="${b.hash}">${ico("dl")}Budget JSON</button></div>`);
  }
  if (act === "dlbudget") {
    const b = D.budgets.find((x) => x.hash === el.dataset.h)!;
    return download(`budget-v${b.budget.version ?? 1}.json`, JSON.stringify(b.budget, null, 2) + "\n", "application/json");
  }
  if (act === "sign") {
    const kind = el.dataset.kind as Kind;
    const label = kind === "object" ? `Objection to ${el.dataset.label}` : kind === "lift" ? "Lift the pause" : "Keep the pause";
    const extra = el.dataset.closed ? `<div class="notice" style="margin-bottom:14px">${ico("info")}<div>This payment's window closed in the snapshot, so the treasury would ignore a new objection. Shown so you can see the flow.</div></div>` : "";
    return signAndShow(kind, el.dataset.subject!, label, extra);
  }
  if (act === "pause") {
    const r = core.slugify((document.getElementById("preason") as HTMLInputElement).value);
    if (!r) return toast("Write a short reason first");
    return signAndShow("freeze", r, `Pause payments: ${r.replace(/-/g, " ")}`);
  }
  if (act === "newkey") {
    const f = document.getElementById("newform")!;
    f.hidden = false;
    (document.getElementById("nname") as HTMLInputElement).focus();
    return;
  }
  if (act === "create") {
    const nm = (document.getElementById("nname") as HTMLInputElement).value.trim();
    const id = (document.getElementById("nid") as HTMLInputElement).value.trim();
    const err = document.getElementById("nerr")!;
    if (!nm) return void (err.textContent = "Enter your name.");
    if (!core.MEMBER_ID_RE.test(id)) return void (err.textContent = "Member id: 1-32 characters, a-z 0-9 _ -.");
    saveMe({ id, name: nm, seed: core.b64u(core.newSeed()), demo: false, created: new Date().toISOString(), backedUp: false });
    toast("Member key created on this device");
    return render();
  }
  if (act === "demo") {
    const m = T.members.find((x) => x.id === el.dataset.id)!;
    // Throwaway key derived from a public string: deliberately NOT the member's registered key.
    const seed = sha256(new TextEncoder().encode(`shield-treasury demo key ${m.id}`));
    saveMe({ id: m.id, name: m.name, seed: core.b64u(seed), demo: true, created: new Date().toISOString(), backedUp: true });
    toast(`Demo mode: signed in as ${m.name}`);
    location.hash = "#/home";
    return render();
  }
  if (act === "backup" && me) {
    download(`${me.id}.pem`, core.seedToPem(core.unb64u(me.seed)), "application/x-pem-file");
    saveMe({ ...me, backedUp: true });
    toast("Key file downloaded");
    return render();
  }
  if (act === "forget" && me) {
    if (!me.demo && !me.backedUp && !confirm("This key is not backed up. Removing it means you can never sign as this member again. Remove it?")) return;
    saveMe(null);
    toast("Key removed from this browser");
    return render();
  }
  if (act === "reopen") return showRequest(sentList()[Number(el.dataset.n)]);
  if (act === "addline") {
    readDraft();
    draft!.lines.push(emptyLine());
    return render();
  }
  if (act === "rmline") {
    readDraft();
    draft!.lines.splice(Number(el.dataset.i), 1);
    return render();
  }
  const box = document.getElementById("draftout") as any;
  if (act === "sharedraft" && box?._b) {
    const link = `${location.origin}${location.pathname}#/propose?b=${core.b64u(new TextEncoder().encode(core.canonicalJson(box._b)))}`;
    return copy(link, "Share link copied");
  }
  if (act === "dldraft" && box?._json) return download(`${box._b.id}.json`, box._json + "\n", "application/json");
  if (act === "copyhash" && box?._hash) return copy(box._hash, "Budget hash copied");
});

window.addEventListener("hashchange", () => {
  closeSheet();
  render();
});
render();
