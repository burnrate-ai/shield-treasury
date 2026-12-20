// Builds the member app (web/dist/index.html) plus the audit report (web/dist/audit.html) from the
// recorded run. The app is static: the treasury snapshot is embedded as JSON, the protocol code
// (web/app/core.ts) and UI (web/app/main.ts) are bundled inline. No backend, no secrets, no trackers.
//   npm run web:build -- [runDir] [outDir]

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { budgetHash, type Budget, type TreasuryConfig } from "../src/budget.js";
import type { TreasuryState } from "../src/tally.js";
import { build as buildAudit } from "./build.js";
import { CSS } from "./app/style.js";

type Ev = Record<string, any>;

export function buildApp(runDir = existsSync("out/run/state.json") ? "out/run" : "examples/run", outDir = "web/dist") {
  buildAudit(runDir, outDir, "audit.html");
  const j = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
  const cfg = j<TreasuryConfig & { address: string }>("treasury/treasury.json");
  const budgets = readdirSync("treasury").filter((f) => /^budget-v\d+\.json$/.test(f)).sort().map((f) => j<Budget>(join("treasury", f)));
  const st = j<TreasuryState>(join(runDir, "state.json"));
  const events: Ev[] = existsSync(join(runDir, "events.jsonl"))
    ? readFileSync(join(runDir, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const pendingFile = readdirSync(runDir).find((f) => f.startsWith("pending"));
  const pending: Record<string, { start: number; amountZat: string; payee: string }> = pendingFile ? j(join(runDir, pendingFile)) : {};
  const files = readdirSync(runDir).filter((f) => /\.(csv|pdf)$/.test(f));
  const name = (id: string) => cfg.members.find((m) => m.id === id)?.name ?? id;
  const tips = events.filter((e) => e.type === "state" && typeof e.tip === "number").map((e) => ({ t: e.t as string, tip: e.tip as number }));
  const tipAt = (t: string) => tips.filter((s) => s.t <= t).pop()?.tip ?? null;
  const heightOf = (txid: string) => st.records.find((r) => r.txid === txid)?.height ?? null;

  const pays = events.filter((e) => e.type === "decision" && e.where === "pay");
  const paid = pays.filter((d) => d.allow && d.txid);
  const lineOf = (payee: string) => (payee?.includes(":") ? payee.split(":")[0] : "");
  const payeeName = (payee: string) => (payee?.includes(":") ? payee.split(":").slice(1).join(":") : "Unknown address");

  const budgetsOut = budgets.map((b) => {
    const h = budgetHash(b);
    const t = st.budgets.find((x) => x.budgetHash === h);
    const spentByLine: Record<string, number> = {};
    if (st.active === h) for (const l of b.lines) spentByLine[l.id] = paid.filter((p) => lineOf(p.payee) === l.id).reduce((a, p) => a + Number(p.amount), 0);
    return { budget: b, hash: h, yes: t?.yes ?? 0, no: t?.no ?? 0, approved: !!t?.approved, approvedAt: t?.approvedAt ?? null, voters: t?.voters ?? {}, active: st.active === h, spentByLine };
  });

  // One row per invoice: its last guard decision, every attempt, and the inference it cost.
  const invoiceIds = [...new Set(events.filter((e) => e.type === "invoice").map((e) => e.invoice as string))];
  const invoices = invoiceIds
    .map((id) => {
      const decs = pays.filter((d) => d.invoice === id);
      const last = decs[decs.length - 1];
      const runs = events.filter((e) => e.type === "invoice" && e.invoice === id);
      const p = last.invoiceHash ? pending[last.invoiceHash] : undefined;
      return {
        id,
        hash: last.invoiceHash as string,
        amount: last.amount as string,
        line: lineOf(last.payee),
        payee: payeeName(last.payee),
        status: last.allow ? "paid" : "denied",
        codes: last.codes as string[],
        messages: last.messages as string[],
        txid: (last.txid as string) ?? null,
        paidAt: last.allow ? tipAt(last.t) : null,
        attempts: decs.map((d) => ({ t: d.t, allow: d.allow, codes: d.codes })),
        costCents: runs.reduce((a, r) => a + (r.overpay?.cents ?? 0), 0),
        overpayOrders: runs.reduce((a, r) => a + (r.overpay?.orders?.length ?? 0), 0),
        fallbackRuns: runs.filter((r) => r.backend && r.backend !== "overpay").length,
        overpayRuns: runs.filter((r) => r.backend === "overpay").length,
        model: runs.find((r) => r.overpay?.model)?.overpay?.model ?? null,
        held: p ? { start: p.start, end: p.start + (cfg.objection?.windowBlocks ?? 0) } : null,
        objections: (st.objections[last.invoiceHash] ?? []).map((o) => ({ member: o.memberId, txid: o.txid, height: o.height })),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  // Activity, newest first, in plain language.
  const activity: { t: string; h: number | null; kind: string; title: string; detail?: string; txid?: string }[] = [];
  const subj = (spec: string) => spec.split(":")[2] ?? "";
  for (const e of events) {
    if (e.type === "memo_tx") {
      for (const raw of e.specs as string[]) {
        const forged = raw.startsWith("!");
        const [m, kind] = raw.replace(/^!/, "").split(":");
        const who = name(m);
        const s = subj(raw);
        const title = forged
          ? `Forged ballot claiming to be ${who}: rejected`
          : kind === "yes" || kind === "no"
            ? `${who} voted ${kind.toUpperCase()} on budget ${s}`
            : kind === "freeze"
              ? `${who} paused all payments`
              : kind === "lift"
                ? `${who} voted to lift the pause`
                : kind === "confirm"
                  ? `${who} voted to keep the pause`
                  : kind === "object"
                    ? `${who} objected to ${s}`
                    : `${who}: ${kind}`;
        activity.push({ t: e.t, h: heightOf(e.txid), kind: forged ? "forged" : kind, title, detail: kind === "freeze" ? `Reason: ${s.replace(/-/g, " ")}` : forged ? "Signature does not match Carol's registered key, so the tally ignores it." : undefined, txid: e.txid });
      }
    } else if (e.type === "decision" && (e.where === "pay" || e.where === "precheck")) {
      const amt = e.amount ? `${e.amount} TAZ to ${payeeName(e.payee)}` : "";
      activity.push(
        e.allow
          ? { t: e.t, h: tipAt(e.t), kind: "paid", title: `Paid ${e.invoice}${amt ? ` · ${amt}` : ""}`, txid: e.txid }
          : { t: e.t, h: tipAt(e.t), kind: "denied", title: `Blocked ${e.invoice}${amt ? ` · ${amt}` : ""}`, detail: (e.codes as string[]).join(", ") },
      );
    }
  }
  activity.reverse();

  const overpayRuns = events.filter((e) => e.type === "invoice" && e.backend === "overpay");
  const data = {
    treasury: { id: cfg.id, name: cfg.name, address: cfg.address, members: cfg.members, quorum: cfg.quorum, yesThreshold: cfg.yesThreshold, pause: cfg.pause, objection: cfg.objection },
    tip: st.tip,
    activeHash: st.active ?? null,
    paused: st.paused ?? null,
    pauses: st.pauses,
    budgets: budgetsOut,
    spent: paid.reduce((a, p) => a + Number(p.amount), 0),
    invoices,
    activity,
    records: st.records,
    overpay: {
      cents: overpayRuns.reduce((a, r) => a + (r.overpay?.cents ?? 0), 0),
      orders: overpayRuns.reduce((a, r) => a + (r.overpay?.orders?.length ?? 0), 0),
      runs: overpayRuns.length,
      fallbackRuns: events.filter((e) => e.type === "invoice" && e.backend && e.backend !== "overpay").length,
      summaryCents: events.filter((e) => e.type === "report").pop()?.summaryCents ?? 0,
    },
    files,
    repo: "https://github.com/burnrate-ai/shield-treasury",
  };

  const js = buildSync({ entryPoints: ["web/app/main.ts"], bundle: true, write: false, format: "iife", minify: true, target: "es2020", platform: "browser", legalComments: "none" }).outputFiles[0].text;
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Shield Treasury · ${cfg.name.replace(/[<&]/g, "")}</title>
<meta name="description" content="Member app for a club's shielded Zcash treasury: vote on the budget, pause payments, object to large ones. Signed requests you send from your own wallet.">
<meta name="theme-color" content="#0d0f13">
<style>${CSS}</style></head><body>
<div id="app" aria-live="polite"><noscript>This app needs JavaScript. The read-only report is at <a href="audit.html">audit.html</a>.</noscript></div>
<div id="toast" role="status" aria-live="polite"></div>
<script id="data" type="application/json">${json}</script>
<script>${js}</script>
</body></html>`;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  return join(outDir, "index.html");
}

if (process.argv[1]?.endsWith("build-app.ts")) console.log(`wrote ${buildApp(process.argv[2], process.argv[3])}`);
