import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeUnified } from "../vendor/shield-zcash/src/address.js";
import type { ReceivedOutput } from "../vendor/shield-zcash/src/wallet.js";
import { newMemberKey, signMemo, encodeMemoText, parseSignedMemo, verifySignedMemo, type Kind } from "../src/ballot.js";
import { budgetHash, compileBudget, validateBudget, canonicalJson, type Budget, type TreasuryConfig } from "../src/budget.js";
import { deriveState } from "../src/tally.js";
import { TreasuryGuard } from "../src/guard.js";

const ua = () => encodeUnified("test", [{ typecode: 3, data: randomBytes(43) }]);
const CAFE = ua();
const HALL = ua();
const ATTACKER = ua();
const keys = { alice: newMemberKey(), bob: newMemberKey(), carol: newMemberKey(), mallory: newMemberKey() };
const cfg: TreasuryConfig = {
  id: "club",
  name: "Club",
  network: "test",
  members: (["alice", "bob", "carol"] as const).map((id) => ({ id, name: id, publicKey: keys[id].publicKey })),
  quorum: 3,
  yesThreshold: 2,
  pause: { blocks: 48 },
  objection: { atLeast: "0.003", windowBlocks: 3, vetoes: 2 },
};
const v1: Budget = {
  treasury: "club",
  id: "meetup",
  version: 1,
  title: "meetup",
  lines: [
    { id: "catering", payee: "Cafe", address: CAFE, maxPerPayment: "0.003", total: "0.005" },
    { id: "hall", payee: "Hall", address: HALL, maxPerPayment: "0.004", total: "0.004" },
  ],
  totalCap: "0.009",
  validUntil: "2026-12-27T00:00:00Z",
  inferenceCapCents: 10,
};
const v2: Budget = { ...v1, id: "meetup-amended", version: 2, lines: [{ ...v1.lines[0], total: "0.006" }, v1.lines[1]], totalCap: "0.010" };
const H1 = budgetHash(v1);
const H2 = budgetHash(v2);
const INV = "ab".repeat(32);
const INV2 = "cd".repeat(32);

let n = 0;
const memo = (who: keyof typeof keys, kind: Kind, subject: string, as: string = who, height: number | null = 100): ReceivedOutput => ({
  txid: (n++).toString(16).padStart(64, "0"),
  index: 0,
  minedHeight: height,
  valueZat: 1000n,
  memo: encodeMemoText(signMemo(keys[who].privatePem, "club", kind, subject, as)),
});
const votes = (h: string, h0 = 100) => [memo("alice", "yes", h, "alice", h0), memo("bob", "yes", h, "bob", h0 + 1), memo("carol", "no", h, "carol", h0 + 2)];
const derive = (rx: ReceivedOutput[], tip = 200) => deriveState(cfg, [v1, v2], rx, [INV, INV2], tip);

test("signed memo round-trips through the memo text and verifies", () => {
  const s = signMemo(keys.alice.privatePem, "club", "yes", H1, "alice");
  const text = encodeMemoText(s);
  assert.ok(text.length < 512);
  const p = parseSignedMemo(text)!;
  assert.deepEqual(p, s);
  assert.ok(verifySignedMemo(p, cfg.members[0], "club", H1));
});

test("parser ignores ordinary memos and malformed ballots", () => {
  for (const m of [undefined, "", "hello", "st1 maybe 7a178bd39ad61813 alice x", "st1 yes NOTHEX0000000000 alice " + "A".repeat(86), "st1 yes 7a178bd39ad61813 alice short"]) assert.equal(parseSignedMemo(m), undefined);
});

test("forged ballot (outsider key claiming to be a member) is rejected", () => {
  const forged = signMemo(keys.mallory.privatePem, "club", "yes", H1, "carol");
  assert.equal(verifySignedMemo(forged, cfg.members[2], "club", H1), false);
  const st = derive([memo("mallory", "yes", H1, "carol")]);
  assert.equal(st.records[0].status, "bad_signature");
  assert.equal(st.budgets[0].yes, 0);
});

test("a ballot cannot be replayed for another budget, treasury, member or choice", () => {
  const s = signMemo(keys.alice.privatePem, "club", "yes", H1, "alice");
  assert.equal(verifySignedMemo({ ...s, subject: H2.slice(0, 16) }, cfg.members[0], "club", H2), false);
  assert.equal(verifySignedMemo(s, cfg.members[0], "other-club", H1), false);
  assert.equal(verifySignedMemo({ ...s, memberId: "bob" }, cfg.members[1], "club", H1), false);
  assert.equal(verifySignedMemo({ ...s, kind: "no" }, cfg.members[0], "club", H1), false);
});

test("tally: quorum + threshold approves, carries ballot txids as evidence", () => {
  const rx = votes(H1);
  const st = derive(rx);
  assert.equal(st.budgets[0].yes, 2);
  assert.equal(st.budgets[0].no, 1);
  assert.ok(st.budgets[0].approved);
  assert.equal(st.active, H1);
  assert.deepEqual(st.budgets[0].approvedBy, [rx[0].txid, rx[1].txid]);
});

test("tally: one vote per member (double vote ignored); unknown members and unconfirmed memos never count", () => {
  const rx = [memo("alice", "yes", H1, "alice", 100), memo("alice", "no", H1, "alice", 101), memo("mallory", "yes", H1, "mallory", 100), memo("bob", "yes", H1, "bob", null)];
  const st = derive(rx);
  assert.deepEqual(
    st.records.map((r) => r.status),
    ["counted", "unknown_member", "duplicate", "unconfirmed"],
  );
  assert.equal(st.budgets[0].yes, 1);
  assert.equal(st.budgets[0].approved, false);
  assert.equal(st.active, undefined);
});

test("budget hash is canonical (key order does not matter) and changes with any field", () => {
  const reordered = JSON.parse(canonicalJson(v1)) as Budget;
  assert.equal(budgetHash(reordered), H1);
  assert.notEqual(budgetHash({ ...v1, validUntil: "2026-12-28T00:00:00Z" }), H1);
});

test("budget compiler: allowlist = budget payees with per-line caps; refuses unapproved or malformed budgets", () => {
  const c = compileBudget(v1, ["tx1"]);
  assert.equal(c.budgetHash, H1);
  assert.deepEqual(c.approvedBy, ["tx1"]);
  assert.deepEqual(c.policy.allowlist.map((a) => [a.address, a.maxPerPayment]), [[CAFE, "0.003"], [HALL, "0.004"]]);
  assert.equal(c.policy.limits.perSession, "0.009");
  assert.deepEqual(c.policy.trustedOrigins, ["agent"]);
  assert.throws(() => compileBudget(v1, []), /only after it is approved/);
  assert.throws(() => validateBudget({ ...v1, totalCap: "0.001" }), /more than totalCap/);
  assert.throws(() => validateBudget({ ...v1, lines: [v1.lines[0], v1.lines[0]] }), /duplicate/);
});

// ---------------- the guard: every DENY path, no wallet involved ----------------

function guard(rx: ReceivedOutput[], opts: { budget?: Budget; now?: number; invoice?: string; tip?: number; dataDir?: string } = {}) {
  const st = derive(rx, opts.tip ?? 200);
  const b = opts.budget ?? v1;
  const t = st.budgets.find((x) => x.budgetHash === budgetHash(b))!;
  const g = new TreasuryGuard(t.approved ? compileBudget(b, t.approvedBy) : undefined, cfg, () => st, { dataDir: opts.dataDir ?? mkdtempSync(join(tmpdir(), "st-")), now: () => opts.now ?? CLOCK });
  g.currentInvoice = opts.invoice;
  return g;
}
let CLOCK = Date.parse("2026-12-20T12:00:00Z");
const later = () => (CLOCK += 3_600_000);
const pay = (address: string, amount: string) => ({ payments: [{ address, amount, memo: "INV" }], origin: "agent", reason: "invoice" });
const codes = (g: TreasuryGuard, address: string, amount: string) => g.check(pay(address, amount)).reasons.map((r) => r.code as string);

test("guard ALLOWs an approved payee within its caps, instantly below the objection threshold", () => {
  const d = guard(votes(H1)).check(pay(CAFE, "0.002"));
  assert.ok(d.allow, JSON.stringify(d.reasons));
});

test("DENY no_approved_budget: spending before quorum", () => {
  assert.deepEqual(codes(guard(votes(H1).slice(0, 2)), CAFE, "0.001"), ["no_approved_budget"]);
});

test("DENY budget_expired", () => {
  assert.deepEqual(codes(guard(votes(H1), { now: Date.parse("2026-12-28T00:00:00Z") }), CAFE, "0.001"), ["budget_expired"]);
});

test("DENY over cap (per payment) and over the line's cumulative total", () => {
  assert.ok(codes(guard(votes(H1)), CAFE, "0.0045").includes("over_per_payment_limit"));
  const g = guard(votes(H1));
  assert.ok(g.check(pay(CAFE, "0.0029")).allow);
  later();
  assert.ok(g.check(pay(CAFE, "0.0021")).allow);
  later();
  assert.deepEqual(codes(g, CAFE, "0.0001"), ["over_line_total"]);
});

test("DENY injected / unapproved payee", () => {
  assert.ok(codes(guard(votes(H1)), ATTACKER, "0.001").includes("recipient_not_allowlisted"));
});

test("objection window: a large payment is queued, then ALLOWED after the window with fewer than k objections", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "st-"));
  const g = guard(votes(H1), { invoice: INV, tip: 200, dataDir });
  const d = g.check(pay(HALL, "0.003"));
  assert.deepEqual(d.reasons.map((r) => r.code as string), ["pending_objection_window"]);
  assert.match(d.reasons[0].message, /until block 203/);
  // still inside the window, one objection (below k = 2)
  const one = [...votes(H1), memo("bob", "object", INV, "bob", 201)];
  assert.deepEqual(codes(guard(one, { invoice: INV, tip: 202, dataDir }), HALL, "0.003"), ["pending_objection_window"]);
  assert.ok(guard(one, { invoice: INV, tip: 203, dataDir }).check(pay(HALL, "0.003")).allow);
});

test("objection window: DENY vetoed_by_members when k members object inside the window (forged objections do not count)", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "st-"));
  guard(votes(H1), { invoice: INV, tip: 200, dataDir }).check(pay(HALL, "0.003"));
  const forged = [...votes(H1), memo("bob", "object", INV, "bob", 201), memo("mallory", "object", INV, "carol", 202)];
  assert.ok(guard(forged, { invoice: INV, tip: 204, dataDir }).check(pay(HALL, "0.003")).allow);
  const dataDir2 = mkdtempSync(join(tmpdir(), "st-"));
  guard(votes(H1), { invoice: INV, tip: 200, dataDir: dataDir2 }).check(pay(HALL, "0.003"));
  const vetoed = [...votes(H1), memo("bob", "object", INV, "bob", 201), memo("carol", "object", INV, "carol", 202)];
  const d = guard(vetoed, { invoice: INV, tip: 204, dataDir: dataDir2 }).check(pay(HALL, "0.003"));
  assert.deepEqual(d.reasons.map((r) => r.code as string), ["vetoed_by_members"]);
  // objections are bound to the invoice hash: they do not veto another invoice
  const other = guard(vetoed, { invoice: INV2, tip: 204, dataDir: dataDir2 });
  assert.deepEqual(codes(other, HALL, "0.003"), ["pending_objection_window"]);
});

test("pause: ONE member pauses everything (DENY treasury_paused citing the memo txid); it auto-expires", () => {
  const rx = [...votes(H1), memo("carol", "freeze", "suspicious-invoice", "carol", 120)];
  const d = guard(rx, { tip: 130 }).check(pay(CAFE, "0.001"));
  assert.deepEqual(d.reasons.map((r) => r.code as string), ["treasury_paused"]);
  assert.match(d.reasons[0].message, new RegExp(rx[3].txid));
  assert.match(d.reasons[0].message, /block 168/);
  assert.ok(guard(rx, { tip: 168 }).check(pay(CAFE, "0.001")).allow, "an unconfirmed pause ends by itself");
});

test("pause: a quorum CONFIRMS it (indefinite) or LIFTS it early", () => {
  const base = [...votes(H1), memo("carol", "freeze", "suspicious-invoice", "carol", 120)];
  const fz = base[3].txid;
  const confirmed = [...base, memo("alice", "confirm", fz, "alice", 121), memo("bob", "confirm", fz, "bob", 122), memo("carol", "confirm", fz, "carol", 123)];
  assert.deepEqual(codes(guard(confirmed, { tip: 999 }), CAFE, "0.001"), ["treasury_paused"]);
  const lifted = [...confirmed, memo("alice", "lift", fz, "alice", 1000), memo("bob", "lift", fz, "bob", 1001), memo("carol", "lift", fz, "carol", 1002)];
  assert.ok(guard(lifted, { tip: 1003 }).check(pay(CAFE, "0.001")).allow);
  const liftedEarly = [...base, memo("alice", "lift", fz, "alice", 121), memo("bob", "lift", fz, "bob", 122), memo("carol", "lift", fz, "carol", 123)];
  assert.ok(guard(liftedEarly, { tip: 130 }).check(pay(CAFE, "0.001")).allow);
  const twoLifts = liftedEarly.slice(0, -1);
  assert.deepEqual(codes(guard(twoLifts, { tip: 130 }), CAFE, "0.001"), ["treasury_paused"]);
});

test("pause: one per member (rate limit), a forged pause does nothing, a late confirm does not revive it", () => {
  const rx = [...votes(H1), memo("carol", "freeze", "a", "carol", 120), memo("carol", "freeze", "b", "carol", 200)];
  const st = derive(rx, 210);
  assert.equal(st.records[4].status, "rate_limited");
  assert.ok(guard(rx, { tip: 210 }).check(pay(CAFE, "0.001")).allow);
  const fake = [...votes(H1), memo("mallory", "freeze", "lol", "alice", 120)];
  assert.ok(guard(fake, { tip: 130 }).check(pay(CAFE, "0.001")).allow);
  const fz = rx[3].txid;
  const late = [...rx.slice(0, 4), memo("alice", "confirm", fz, "alice", 170), memo("bob", "confirm", fz, "bob", 171), memo("carol", "confirm", fz, "carol", 172)];
  const s2 = derive(late, 180);
  assert.deepEqual(s2.records.slice(4).map((r) => r.status), ["pause_over", "pause_over", "pause_over"]);
  assert.equal(s2.paused, undefined);
});

test("DENY superseded_budget: an approved amendment replaces the policy a treasurer was compiled from", () => {
  const both = [...votes(H1), ...votes(H2, 130)];
  assert.deepEqual(codes(guard(both, { budget: v1 }), CAFE, "0.001"), ["superseded_budget"]);
  const g2 = guard(both, { budget: v2 });
  assert.ok(g2.check(pay(CAFE, "0.0029")).allow);
  later();
  const d2 = g2.check(pay(CAFE, "0.0029"));
  assert.ok(d2.allow, JSON.stringify(d2.reasons)); // v2 raised catering to 0.006
});

// ---------------- found in review: regressions ----------------

test("tally: a YES minority never approves, even when quorum and the YES threshold are met", () => {
  const dave = newMemberKey();
  const eve = newMemberKey();
  const five: TreasuryConfig = { ...cfg, members: [...cfg.members, { id: "dave", name: "dave", publicKey: dave.publicKey }, { id: "eve", name: "eve", publicKey: eve.publicKey }] };
  const m = (pem: string, id: string, kind: Kind, h: number): ReceivedOutput => ({ txid: (n++).toString(16).padStart(64, "0"), index: 0, minedHeight: h, valueZat: 1000n, memo: encodeMemoText(signMemo(pem, "club", kind, H1, id)) });
  const rx = [m(keys.alice.privatePem, "alice", "no", 100), m(keys.bob.privatePem, "bob", "no", 101), m(keys.carol.privatePem, "carol", "no", 102), m(dave.privatePem, "dave", "yes", 103), m(eve.privatePem, "eve", "yes", 104)];
  const t = deriveState(five, [v1], rx, [], 200).budgets[0];
  assert.deepEqual([t.yes, t.no, t.approved], [2, 3, false]);
});

test("tally: a budget written for another treasury is not votable here", () => {
  const foreign: Budget = { ...v1, treasury: "other-club" };
  const st = deriveState(cfg, [foreign], votes(budgetHash(foreign)), [], 200);
  assert.equal(st.budgets.length, 0);
  assert.equal(st.active, undefined);
  assert.ok(st.records.every((r) => r.status === "unknown_subject"));
});

test("objection window is bound to the payee and amount the members saw: changing either restarts it", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "st-"));
  assert.deepEqual(codes(guard(votes(H1), { invoice: INV, tip: 200, dataDir }), HALL, "0.003"), ["pending_objection_window"]);
  // window over (203): a bigger amount, or another approved payee, under the same invoice hash must wait again
  const bigger = guard(votes(H1), { invoice: INV, tip: 203, dataDir }).check(pay(HALL, "0.004"));
  assert.deepEqual(bigger.reasons.map((r) => r.code as string), ["pending_objection_window"]);
  assert.match(bigger.reasons[0].message, /queued at block 203; members can object until block 206/);
  assert.deepEqual(codes(guard(votes(H1), { invoice: INV, tip: 205, dataDir }), CAFE, "0.003"), ["pending_objection_window"]);
  // the entry now describes CAFE 0.003 queued at 205; exactly that goes through at 208
  assert.deepEqual(codes(guard(votes(H1), { invoice: INV, tip: 207, dataDir }), CAFE, "0.003"), ["pending_objection_window"]);
  assert.ok(guard(votes(H1), { invoice: INV, tip: 208, dataDir }).check(pay(CAFE, "0.003")).allow);
});

test("DENY invoice_already_paid: one invoice hash is paid once (large or small), and its queue entry is used up", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "st-"));
  guard(votes(H1), { invoice: INV, tip: 200, dataDir }).check(pay(HALL, "0.003"));
  const g = guard(votes(H1), { invoice: INV, tip: 203, dataDir });
  assert.ok(g.check(pay(HALL, "0.003")).allow);
  assert.deepEqual(g.pending(), {});
  later();
  assert.deepEqual(codes(guard(votes(H1), { invoice: INV, tip: 204, dataDir }), HALL, "0.001"), ["invoice_already_paid"]);
  const small = guard(votes(H1), { invoice: INV2, tip: 204, dataDir });
  assert.ok(small.check(pay(CAFE, "0.001")).allow);
  later();
  assert.deepEqual(codes(small, CAFE, "0.001"), ["invoice_already_paid"]);
  // a dry run (commit: false) records nothing
  const dry = guard(votes(H1), { invoice: "ef".repeat(32), tip: 204 });
  assert.ok(dry.check(pay(CAFE, "0.001"), { commit: false }).allow);
  assert.ok(dry.check(pay(CAFE, "0.001"), { commit: false }).allow);
});

test("objections count once per member, and a replayed objection memo adds nothing", () => {
  const o = memo("bob", "object", INV, "bob", 201);
  const st = derive([...votes(H1), o, { ...o, txid: "f".repeat(64), minedHeight: 202 }, memo("bob", "object", INV, "bob", 202)], 210);
  assert.equal(st.objections[INV].length, 1);
  assert.equal(st.records.filter((r) => r.kind === "object" && r.status === "duplicate").length, 2);
});

test("a vote memo replayed in a later transaction is a duplicate, and a NO cannot be flipped by a later YES", () => {
  const no = memo("carol", "no", H1, "carol", 100);
  const st = derive([memo("alice", "yes", H1, "alice", 100), no, { ...no, txid: "e".repeat(64), minedHeight: 105 }, memo("carol", "yes", H1, "carol", 106), memo("bob", "yes", H1, "bob", 107)]);
  const t = st.budgets.find((b) => b.budgetHash === H1)!;
  assert.deepEqual([t.yes, t.no, t.voters.carol], [2, 1, "no"]);
});
