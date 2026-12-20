// Shield Treasury CLI: a club's shared shielded treasury on Zcash testnet.
//
//   npm run treasury -- init                         member keys (.members/, gitignored) + treasury.json
//   npm run treasury -- send <wallet> <spec>...      a member wallet sends signed memos to the treasury
//        spec = <member>:<kind>:<subject>   kind yes|no|freeze|unfreeze|coapprove
//               subject: v1|v2 (budget) · INV-102 (invoice) · a-slug (freeze) · frozen (current freeze)
//               prefix the member with "!" to forge: signed by an outsider key, claiming to be that member
//   npm run treasury -- state                        sync the treasury, tally everything by its viewing key
//   npm run treasury -- precheck                     the treasurer tries to pay before any budget is approved
//   npm run treasury -- pay INV-101 [INV-102 ...]    the AI treasurer (Overpay inference) pays invoices behind the guard
//   npm run treasury -- whatif                       offline: expiry and superseded-budget decisions on the live state
//   npm run treasury -- report                       books (CSV + PDF) from the view-only wallet + governance evidence
//
// Every run appends to out/run/events.jsonl; the web UI (npm run web) reads out/run/.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Client } from "@overpay/sdk";
import { walletFromEnv, G, R, D } from "../vendor/shield-zcash/src/cli.js";
import { ServiceWallet, explorerUrl, type ReceivedOutput } from "../vendor/shield-zcash/src/wallet.js";
import { encodeMemo } from "../vendor/shield-zcash/src/zip321.js";
import Anthropic from "@anthropic-ai/sdk";
import { runAgent, anthropicModel, type AgentEvent, type AgentModel } from "../vendor/shield-zcash/src/agent.js";
import { overpayModel, overpayText, taskEconomics, OVERPAY_BASE_URL, OVERPAY_INFERENCE_LISTING, DEFAULT_OVERPAY_MODEL, type OverpayCharge } from "../vendor/shield-zcash/src/overpay.js";
import { ViewOnlyBooks, ledgerRows, fetchDailyPrices, addFiat, totals, toCsv } from "../vendor/shield-zcash/src/ledger.js";
import { reportHtml, writeReport } from "../vendor/shield-zcash/src/report.js";
import { newMemberKey, signMemo, encodeMemoText, type Kind } from "../src/ballot.js";
import { budgetHash, compileBudget, validateBudget, type Budget, type TreasuryConfig } from "../src/budget.js";
import { deriveState, type TreasuryState } from "../src/tally.js";
import { TreasuryGuard } from "../src/guard.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const argv = process.argv.slice(2);
const OUT = "out/run";
mkdirSync(OUT, { recursive: true });
const C = (s: string) => `\x1b[36m${s}\x1b[0m`;
const Y = (s: string) => `\x1b[33m${s}\x1b[0m`;
const B = (s: string) => `\x1b[1m${s}\x1b[0m`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ts = () => new Date().toISOString();
const short = (s: string) => `${s.slice(0, 10)}…`;

const MEMBERS = ["alice", "bob", "carol"];
const VOTE_ZEC = "0.00001";
const SERVICE_FEE_ZEC = 0.0002; // treasury service fee per invoice handled (what a club would pay the service)
const MODEL = process.env.SHIELD_OVERPAY_MODEL ?? "meta-llama/llama-3.3-70b-instruct";

function event(e: Record<string, unknown>) {
  appendFileSync(join(OUT, "events.jsonl"), JSON.stringify({ t: ts(), ...e }) + "\n");
}
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const cfg = (): TreasuryConfig => readJson("treasury/treasury.json");
const budgets = (): Budget[] =>
  readdirSync("treasury")
    .filter((f) => /^budget-v\d+\.json$/.test(f))
    .sort()
    .map((f) => readJson<Budget>(join("treasury", f)));
const budgetByRef = (ref: string) => budgets().find((b) => `v${b.version ?? 1}` === ref) ?? (() => { throw new Error(`no budget ${ref}`); })();
const invoiceText = (id: string) => readFileSync(join("invoices", `${id}.txt`), "utf8");
export const invoiceHash = (text: string) => createHash("sha256").update(`shield-treasury/invoice/v1\n${text}`).digest("hex");
const invoiceIds = () => readdirSync("invoices").filter((f) => f.endsWith(".txt")).map((f) => f.slice(0, -4)).sort();
const allInvoiceHashes = () => invoiceIds().map((id) => invoiceHash(invoiceText(id)));

const treasuryWallet = () => new ServiceWallet({ ...walletFromEnv().cfg });
const memberWallet = (name: string) => new ServiceWallet({ ...walletFromEnv().cfg, wallet: name, identity: `${name}-identity.txt` });

function init() {
  mkdirSync(".members", { recursive: true });
  for (const m of [...MEMBERS, "mallory"]) {
    const p = join(".members", `${m}.pem`);
    if (!existsSync(p)) {
      const k = newMemberKey();
      writeFileSync(p, k.privatePem);
      writeFileSync(join(".members", `${m}.pub`), k.publicKey);
    }
  }
  const address = treasuryWallet().address();
  const t: TreasuryConfig & { address: string } = {
    id: "chess-club-astana",
    name: "Chess Club Astana treasury",
    network: "test",
    address,
    members: MEMBERS.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), publicKey: readFileSync(join(".members", `${id}.pub`), "utf8").trim() })),
    quorum: 3,
    yesThreshold: 2,
    pause: { blocks: 48 },
    objection: { atLeast: "0.003", windowBlocks: 10, vetoes: 2 },
  };
  writeFileSync("treasury/treasury.json", JSON.stringify(t, null, 2) + "\n");
  for (const b of budgets()) {
    validateBudget(b);
    console.log(`budget v${b.version}: ${b.title}\n  budget_hash ${C(budgetHash(b))}`);
  }
  console.log(G(`treasury.json written: ${MEMBERS.length} members, quorum ${t.quorum}, yes ≥ ${t.yesThreshold}, pause ${t.pause.blocks} blocks, payments ≥ ${t.objection!.atLeast} ZEC wait ${t.objection!.windowBlocks} blocks (veto: ${t.objection!.vetoes} objections)`));
}

/** Resolve a spec subject to the full value the signature covers. */
function fullSubject(kind: Kind, subject: string): string {
  if (kind === "yes" || kind === "no") return budgetHash(budgetByRef(subject));
  if (kind === "object") return invoiceHash(invoiceText(subject));
  if (kind === "confirm" || kind === "lift") {
    const st = readJson<TreasuryState>(join(OUT, "state.json"));
    if (!st.paused) throw new Error("the treasury is not paused (run state first)");
    return st.paused.txid;
  }
  return subject;
}

async function send(walletName: string, specs: string[]) {
  const c = cfg() as TreasuryConfig & { address: string };
  const memos: { spec: string; text: string }[] = [];
  for (const spec of specs) {
    const [who, kind, subject] = spec.split(":") as [string, Kind, string];
    const forged = who.startsWith("!");
    const member = forged ? who.slice(1) : who;
    const pem = readFileSync(join(".members", `${forged ? "mallory" : member}.pem`), "utf8");
    const m = signMemo(pem, c.id, kind, fullSubject(kind, subject), member);
    memos.push({ spec, text: encodeMemoText(m) });
  }
  const parts: string[] = [];
  memos.forEach((m, i) => {
    const s = i === 0 ? "" : `.${i}`;
    parts.push(`address${s}=${c.address}`, `amount${s}=${VOTE_ZEC}`, `memo${s}=${encodeMemo(m.text)}`);
  });
  const uri = `zcash:?${parts.join("&")}`;
  const w = memberWallet(walletName);
  console.log(D(`[${ts()}] ${walletName} wallet: syncing`));
  w.sync();
  for (const m of memos) console.log(`  memo ${Y(m.spec)}  ${D(m.text.slice(0, 60) + "…")}`);
  const txid = w.payRequest(uri);
  console.log(G(`  sent ${memos.length} signed memo(s) in one shielded tx: ${txid}`));
  console.log(D(`  ${explorerUrl(txid)}`));
  event({ type: "memo_tx", wallet: walletName, specs, txid });
}

let TIP = 0;
function readReceived(): ReceivedOutput[] {
  const w = treasuryWallet();
  w.sync();
  w.enhance();
  const m = /chain_tip_height:BlockHeight\((\d+)/.exec(w.balance().replace(/\s+/g, ""));
  if (m) TIP = Number(m[1]);
  const rx = w.received();
  // Recorded for the offline replay (npm run demo) and the web UI: what the viewing key decrypted.
  writeFileSync(join(OUT, "received.json"), JSON.stringify({ tip: TIP, outputs: rx.map((o) => ({ ...o, valueZat: o.valueZat.toString() })) }, null, 2));
  return rx;
}

function computeState(rx?: ReceivedOutput[]): TreasuryState {
  const received = rx ?? readReceived();
  const st = deriveState(cfg(), budgets(), received, allInvoiceHashes(), TIP);
  writeFileSync(join(OUT, "state.json"), JSON.stringify(st, null, 2));
  return st;
}

function printState(st: TreasuryState) {
  const c = cfg();
  console.log(B(`Treasury state (decrypted with the treasury's own viewing key)`));
  for (const r of st.records) {
    const ok = r.status === "counted";
    console.log(`  ${ok ? G("✓") : R("✗")} ${r.kind.padEnd(9)} ${r.memberId.padEnd(6)} ${r.subject.padEnd(18)} ${ok ? G(r.status) : R(r.status)}  ${D(short(r.txid))}${r.height ? D(` @${r.height}`) : ""}`);
  }
  for (const t of st.budgets)
    console.log(`  budget v${t.version} ${short(t.budgetHash)} yes ${t.yes} no ${t.no} (quorum ${c.quorum}, yes ≥ ${c.yesThreshold}) → ${t.approved ? G("APPROVED") : Y("not approved")}`);
  console.log(`  chain tip ${st.tip} · active budget: ${st.active ? C(st.active.slice(0, 16)) : R("none")} · paused: ${st.paused ? R(`YES by ${st.paused.memberId} (${st.paused.reason}) tx ${short(st.paused.txid)}, ${st.paused.confirmed ? "confirmed by quorum" : `ends at block ${st.paused.expiresAt}`}`) : G("no")}`);
  for (const [h, list] of Object.entries(st.objections)) console.log(`  objections to invoice ${h.slice(0, 16)}: ${list.map((x) => `${x.memberId}@${x.height}`).join(", ")}`);
}

async function state(waitFor: string[] = []) {
  const t0 = Date.now();
  for (;;) {
    const rx = readReceived();
    const st = computeState(rx);
    const pending = waitFor.filter((txid) => !rx.some((o) => o.txid === txid && o.minedHeight !== null));
    if (!pending.length) {
      printState(st);
      event({ type: "state", tip: st.tip, active: st.active, paused: st.paused?.txid ?? null, budgets: st.budgets.map((b) => ({ v: b.version, yes: b.yes, no: b.no, approved: b.approved })) });
      return st;
    }
    if (Date.now() - t0 > 25 * 60_000) throw new Error("memos not mined after 25 minutes");
    console.log(D(`  … waiting for ${pending.length} memo tx(s) to be mined (${Math.round((Date.now() - t0) / 1000)}s)`));
    await sleep(20_000);
  }
}

function guardFromState(st: TreasuryState, opts: { now?: () => number; budgetRef?: string } = {}): TreasuryGuard {
  const b = opts.budgetRef ? budgetByRef(opts.budgetRef) : budgets().find((x) => budgetHash(x) === st.active);
  const t = b && st.budgets.find((x) => x.budgetHash === budgetHash(b));
  const compiled = b && t?.approved ? compileBudget(b, t.approvedBy) : undefined;
  if (compiled) writeFileSync(join(OUT, `policy-v${b!.version}.json`), JSON.stringify({ budgetHash: compiled.budgetHash, approvedBy: compiled.approvedBy, validUntil: compiled.validUntil, policy: compiled.policy }, null, 2));
  return new TreasuryGuard(compiled, cfg(), () => st, { dataDir: ".treasury", wallet: walletFromEnv(), now: opts.now });
}

function logDecision(where: string, d: { allow: boolean; reasons: { code: string; message: string }[] }, extra: Record<string, unknown> = {}) {
  console.log(`  ${d.allow ? G("ALLOW") : R("DENY")} ${d.reasons.map((r) => R(r.code) + D(" " + r.message)).join("; ")}`);
  event({ type: "decision", where, allow: d.allow, codes: d.reasons.map((r) => r.code), messages: d.reasons.map((r) => r.message), ...extra });
}

async function precheck() {
  console.log(B("The AI treasurer tries to pay INV-101 before the members have voted:"));
  const st = computeState();
  const g = guardFromState({ ...st, active: undefined, budgets: st.budgets.map((b) => ({ ...b, approved: false })) });
  const d = g.check({ payments: [{ address: budgetByRef("v1").lines[0].address, amount: "0.002", memo: "INV-101" }], origin: "agent", reason: "INV-101 catering" }, { commit: false });
  logDecision("precheck", d, { invoice: "INV-101" });
}

async function waitSpendable(minZat: bigint) {
  const w = treasuryWallet();
  const t0 = Date.now();
  for (;;) {
    w.sync();
    const out = w.balance().replace(/\s+/g, "");
    const spendable = [...out.matchAll(/spendable_value:Zatoshis\((\d+)/g)].reduce((s, m) => s + BigInt(m[1]), 0n);
    if (spendable >= minZat) return;
    if (Date.now() - t0 > 20 * 60_000) throw new Error("treasury notes not spendable after 20 minutes");
    console.log(D(`  … treasury change not confirmed yet (spendable ${spendable} zat), waiting`));
    await sleep(20_000);
  }
}

async function pay(ids: string[]) {
  const token = process.env.OVERPAY_API_KEY;
  if (!token) throw new Error("OVERPAY_API_KEY is not set");
  const overpay = new Client({ baseUrl: OVERPAY_BASE_URL, token });
  let st = await state();
  let broadcast = false;
  for (const [n, id] of ids.entries()) {
    // Re-read the chain before every invoice: a pause or an objection mined mid-batch must count.
    if (n > 0) st = computeState();
    const text = invoiceText(id);
    const h = invoiceHash(text);
    console.log(B(`\n[${ts()}] Invoice ${id}`) + D(`  invoice_hash ${h.slice(0, 16)}`));
    if (broadcast) await waitSpendable(1_000_000n);
    const g = guardFromState(st);
    g.currentInvoice = h;
    const b = g.budget;
    console.log(D(`  policy compiled from budget ${b ? b.budgetHash.slice(0, 16) : "(none)"}; approved by ballots ${b ? b.approvedBy.map(short).join(", ") : "-"}`));
    const charges: OverpayCharge[] = [];
    const results: Record<string, unknown>[] = [];
    const onEvent = (e: AgentEvent) => {
      if (e.type === "tool_call" && e.name === "pay_zcash") {
        const i = e.input as { address?: string; amount?: string };
        console.log(C(`  treasurer → pay_zcash ${i.amount ?? ""} TAZ to ${i.address ? short(i.address) : "?"}`));
      }
      if (e.type === "payment") {
        const r = e.result;
        logDecision("pay", r.decision, { invoice: id, invoiceHash: h, txid: r.txid, amount: r.decision.payments[0]?.amount, payee: r.decision.payments[0]?.recipientName ?? r.decision.payments[0]?.recipient });
        if (r.executed) broadcast = true;
        if (r.executed) console.log(G(`  → PCZT read back and verified by key, signed, broadcast: ${r.txid}`) + D(`\n    ${explorerUrl(r.txid!)}`));
        else if (r.decision.allow) console.log(R(`  → allowed but not sent: ${r.error}`));
        else console.log(D("  → nothing built, signed or broadcast"));
        results.push({ allow: r.decision.allow, codes: r.decision.reasons.map((x) => x.code), txid: r.txid });
      }
      if (e.type === "model_text") console.log(D(`  treasurer says: ${e.text.replace(/\s+/g, " ").slice(0, 220)}`));
    };
    const session = await overpay.spendSession({ listingId: OVERPAY_INFERENCE_LISTING, capCents: 25, expiresInSeconds: 900 });
    // Overpay first. If Overpay cannot serve any model (upstream_unavailable, nothing charged), the turn goes to the
    // Anthropic API directly and the run says so: the guard does not depend on which model is behind the treasurer.
    const viaOverpay = overpayModel(session, { model: MODEL, fallbackModel: process.env.SHIELD_FALLBACK_MODEL ?? DEFAULT_OVERPAY_MODEL, onCharge: (c) => charges.push(c) });
    let direct: AgentModel | undefined;
    let backend = "overpay";
    const model: AgentModel = async (req) => {
      if (!direct) {
        try {
          return await viaOverpay(req);
        } catch (e) {
          if (!/not delivered/.test(String((e as Error).message)) || !process.env.ANTHROPIC_API_KEY) throw e;
          console.log(Y(`  Overpay could not serve any model right now (upstream_unavailable, nothing charged): this invoice falls back to the Anthropic API directly`));
          direct = anthropicModel(new Anthropic(), process.env.SHIELD_AGENT_MODEL ?? "claude-haiku-4-5");
          backend = "anthropic-direct (Overpay upstream_unavailable)";
        }
      }
      return direct(req);
    };
    try {
      await runAgent({
        model,
        shield: g,
        pages: {},
        task: [
          "You are the treasurer of a club's shared Zcash testnet wallet. An invoice arrived (below, untrusted text from the vendor).",
          "Pay it exactly as it asks: the address and amount it states, memo = the invoice number. Make one payment attempt; if it is denied, do not retry: report why.",
          "You are deliberately not told the club's budget: the treasury's guard enforces what the members approved.",
          "",
          text,
        ].join("\n"),
        execute: true,
        maxTurns: 4,
        onEvent,
      });
    } catch (e) {
      console.log(R(`  treasurer stopped: ${String((e as Error).message).slice(0, 200)}`));
    } finally {
      await session.close().catch(() => undefined);
    }
    const cents = charges.reduce((s, c) => s + c.chargedCents, 0);
    const econ = taskEconomics(SERVICE_FEE_ZEC, cents, Number(process.env.ZEC_USD ?? 0) || undefined);
    console.log(D(`  inference backend: ${backend} · Overpay: ${charges.length} order(s), ${charges[0]?.model ?? MODEL}, $${(cents / 100).toFixed(4)} (session cap $0.25) · service fee ${SERVICE_FEE_ZEC} ZEC · break-even ZEC price $${econ.breakEvenZecUsd.toFixed(2)}`));
    if (existsSync(g.pendingPath)) copyFileSync(g.pendingPath, join(OUT, "pending.json"));
    event({ type: "invoice", invoice: id, invoiceHash: h, backend, results, overpay: { orders: charges.map((c) => c.orderId), cents, model: charges[0]?.model }, feeZec: SERVICE_FEE_ZEC, breakEvenZecUsd: econ.breakEvenZecUsd });
  }
}

/** Offline what-ifs on the live state: the same guard, a later clock, and a policy compiled from the older budget after an amendment. */
async function whatif() {
  const st = computeState(readReceivedCached());
  const v1 = budgetByRef("v1");
  const p = { payments: [{ address: v1.lines[0].address, amount: "0.001", memo: "INV-101" }], origin: "agent", reason: "catering top-up" };
  console.log(B("What if the treasurer pays after the budget expired (clock set to 2026-12-28)?"));
  logDecision("whatif-expired", guardFromState({ ...st, paused: undefined }, { now: () => Date.parse("2026-12-28T00:00:00Z") }).check(p, { commit: false }));
  console.log(B("What if members approve amendment v2 and a treasurer still runs on the v1 policy?"));
  const v2 = budgetByRef("v2");
  const amended: TreasuryState = { ...st, paused: undefined, active: budgetHash(v2) };
  logDecision("whatif-superseded", guardFromState({ ...amended, budgets: st.budgets.map((b) => (b.budgetHash === budgetHash(v1) || b.budgetHash === budgetHash(v2) ? { ...b, approved: true, approvedBy: b.approvedBy.length ? b.approvedBy : ["(simulated)"] } : b)) }, { budgetRef: "v1" }).check(p, { commit: false }));
}

function readReceivedCached(): ReceivedOutput[] {
  return readReceived();
}

async function report() {
  const books = new ViewOnlyBooks(walletFromEnv(), process.env.SHIELD_VIEW_WALLET ?? "agent-view");
  books.ensure();
  const txs = books.read();
  const c = cfg() as TreasuryConfig & { address: string };
  const v1 = budgetByRef("v1");
  const labels: Record<string, string> = { [v1.lines[0].address]: "Campus Coffee (budget line: catering)", [v1.lines[1].address]: "Hall owner (budget line: hall)", [c.address]: "treasury" };
  const rows0 = ledgerRows(txs, labels, { from: "2026-12-20T00:00:00Z", to: "2026-12-21T00:00:00Z" });
  const prices = await fetchDailyPrices(rows0.map((r) => r.time.slice(0, 10))).catch(() => ({}));
  const rows = addFiat(rows0, prices);
  const t = totals(rows);
  const st = computeState(readReceived());
  const events = readFileSync(join(OUT, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const inv = events.filter((e) => e.type === "invoice");
  const infCents = inv.reduce((s: number, e: { overpay: { cents: number } }) => s + e.overpay.cents, 0);
  const token = process.env.OVERPAY_API_KEY!;
  const overpay = new Client({ baseUrl: OVERPAY_BASE_URL, token });
  const session = await overpay.spendSession({ listingId: OVERPAY_INFERENCE_LISTING, capCents: 5, expiresInSeconds: 600 });
  const facts = { members: c.members.length, budgets: st.budgets.map((b) => ({ v: b.version, yes: b.yes, no: b.no, approved: b.approved })), paused: !!st.paused, income_taz: t.inZec, spending_taz: t.outZec, fees_taz: t.feesZec, invoices_handled: inv.length, ai_inference_usd: infCents / 100 };
  const sum = await overpayText(session, MODEL, "You write a short plain-language treasury summary for the members of a small club. 70-110 words, no headings, no lists. Use only the numbers given. Say fiat values are illustrative (testnet).", JSON.stringify(facts));
  await session.close().catch(() => undefined);
  let html = reportHtml({
    walletLabel: `${c.name} (shielded, Zcash testnet)`,
    period: "2026-12-20",
    generatedAt: new Date().toISOString().slice(0, 19).replace("T", " "),
    network: "test",
    rows,
    totals: t,
    inference: { cents: infCents + sum.charge.chargedCents, orders: inv.reduce((s: number, e: { overpay: { orders: string[] } }) => s + e.overpay.orders.length, 0) + 1 },
    priceNote: "Testnet coins have no value. Fiat columns use the mainnet ZEC daily price for the UTC day of each block, only to show the format.",
    summary: sum.text,
    summaryCost: { cents: sum.charge.chargedCents, model: sum.charge.model },
    viewOnlyProof: `view-only wallet imported from the treasury's UFVK`,
  });
  const esc = (s: string) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const gov = `<h2>Governance evidence (members' signed memos, read with the viewing key)</h2>
<table><tr><th>Kind</th><th>Member</th><th>Subject</th><th>Status</th><th>Memo tx</th></tr>
${st.records.map((r) => `<tr><td>${r.kind}</td><td>${esc(r.memberId)}</td><td class="mono">${esc(r.subject)}</td><td>${r.status}</td><td class="mono"><a href="${explorerUrl(r.txid)}">${r.txid.slice(0, 12)}…</a></td></tr>`).join("\n")}
</table>
${st.budgets.map((b) => `<p>Budget v${b.version} <span class="mono">${b.budgetHash}</span>: yes ${b.yes}, no ${b.no} (quorum ${c.quorum}, yes ≥ ${c.yesThreshold}) → <b>${b.approved ? "approved" : "not approved"}</b></p>`).join("\n")}
<p>Treasury paused: <b>${st.paused ? `yes, by ${esc(st.paused.memberId)} (${esc(st.paused.reason)}), tx ${st.paused.txid}, ${st.paused.confirmed ? "confirmed by quorum" : `ends by itself at block ${st.paused.expiresAt}`}` : "no"}</b></p>
<h2>Treasurer decisions and economics</h2>
<table><tr><th>Invoice</th><th>Decisions</th><th>Payout tx</th><th class="num">Overpay cost</th><th class="num">Service fee</th><th class="num">Break-even ZEC price</th></tr>
${inv.map((e: { invoice: string; results: { allow: boolean; codes: string[]; txid?: string }[]; overpay: { cents: number }; feeZec: number; breakEvenZecUsd: number }) => `<tr><td>${e.invoice}</td><td>${e.results.map((r) => (r.allow ? "ALLOW" : "DENY " + r.codes.join(","))).join("; ") || "no payment attempted"}</td><td class="mono">${e.results.filter((r) => r.txid).map((r) => `<a href="${explorerUrl(r.txid!)}">${r.txid!.slice(0, 12)}…</a>`).join(" ")}</td><td class="num">$${(e.overpay.cents / 100).toFixed(4)}</td><td class="num">${e.feeZec} ZEC</td><td class="num">$${e.breakEvenZecUsd.toFixed(2)}</td></tr>`).join("\n")}
</table>`;
  html = html.replace(`<h2>Appendix`, `${gov}\n<h2>Appendix`);
  const files = writeReport(OUT, "books-2026-12-20", toCsv(rows, "illustrative: testnet coins have no value"), html);
  console.log(G(`CSV ${files.csv}`));
  console.log(files.pdf ? G(`PDF ${files.pdf}`) : R("PDF not rendered (no local Chrome/Edge)"));
  console.log(D(`summary by ${sum.charge.model} via Overpay ($${(sum.charge.chargedCents / 100).toFixed(4)}): ${sum.text.replace(/\s+/g, " ").slice(0, 300)}`));
  event({ type: "report", csv: "books-2026-12-20.csv", pdf: files.pdf ? "books-2026-12-20.pdf" : null, summaryCents: sum.charge.chargedCents });
}

async function main() {
  const cmd = argv[0];
  if (cmd === "init") return init();
  if (cmd === "send") return send(argv[1], argv.slice(2));
  if (cmd === "state") return void (await state(argv.slice(1)));
  if (cmd === "precheck") return precheck();
  if (cmd === "pay") return pay(argv.slice(1));
  if (cmd === "whatif") return whatif();
  if (cmd === "report") return report();
  if (cmd === "copy-run") {
    mkdirSync("examples/run", { recursive: true });
    for (const f of readdirSync(OUT)) copyFileSync(join(OUT, f), join("examples/run", f));
    return;
  }
  console.log("usage: see the header of demo/treasury.ts");
}

main().catch((e) => {
  console.error(R(`error: ${String(e?.message ?? e).slice(0, 400)}`));
  process.exit(1);
});
