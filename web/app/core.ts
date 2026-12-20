// Browser-side protocol code for the member app. Pure functions, no DOM, so the same code runs in the
// browser and in the Node test that checks its output against the treasury's own parser and tally
// (src/ballot.ts, src/tally.ts). It mirrors src/ballot.ts and src/budget.ts byte for byte:
//   signed message  shield-treasury/v1|<treasury id>|<kind>|<FULL subject>|<member id>
//   memo text       st1 <kind> <short subject> <member id> <ed25519 signature, base64url>
//   budget hash     sha256("shield-treasury/budget/v1\n" + canonical JSON)
// The app never holds funds or the treasury's keys: it signs a memo with the member's own key and
// turns it into a ZIP 321 payment request the member sends from their own wallet.

import * as ed from "@noble/ed25519";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64urlnopad } from "@scure/base";

export type Kind = "yes" | "no" | "freeze" | "confirm" | "lift" | "object";

/** Amount of each memo-carrying payment (same as the CLI's VOTE_ZEC). */
export const MEMO_PAYMENT_ZEC = "0.00001";
export const MEMO_MAX_BYTES = 512;

const enc = new TextEncoder();
export const b64u = (b: Uint8Array) => base64urlnopad.encode(b);
export const unb64u = (s: string) => base64urlnopad.decode(s);
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export const signedMessage = (treasuryId: string, kind: Kind, fullSubject: string, memberId: string) =>
  enc.encode(`shield-treasury/v1|${treasuryId}|${kind}|${fullSubject}|${memberId}`);

export const shortSubject = (kind: Kind, full: string) => (kind === "freeze" ? full : full.slice(0, 16));

export const MEMBER_ID_RE = /^[a-z0-9_-]{1,32}$/;

/** "Vendor invoice looks wrong!" -> "vendor-invoice-looks-wrong" (a freeze reason must be a slug). */
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");

export function checkSubject(kind: Kind, fullSubject: string) {
  if (kind === "freeze" && !/^[a-z0-9-]{1,40}$/.test(fullSubject)) throw new Error("A pause reason must be 1-40 characters: a-z, 0-9 and dashes.");
  if (kind !== "freeze" && !/^[0-9a-f]{16,}$/.test(fullSubject)) throw new Error(`${kind}: the subject must be a hex hash`);
}

// ---------- member keys ----------

/** PKCS#8 DER prefix for an ed25519 private key: the 32-byte seed follows. Same format the CLI writes to .members/<id>.pem. */
const PKCS8_ED25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

export function newSeed(): Uint8Array {
  return ed.utils.randomSecretKey();
}

export async function publicKeyOf(seed: Uint8Array): Promise<string> {
  return b64u(await ed.getPublicKeyAsync(seed));
}

const stdB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unStdB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function seedToPem(seed: Uint8Array): string {
  const der = new Uint8Array(PKCS8_ED25519.length + 32);
  der.set(PKCS8_ED25519);
  der.set(seed, PKCS8_ED25519.length);
  return `-----BEGIN PRIVATE KEY-----\n${stdB64(der)}\n-----END PRIVATE KEY-----\n`;
}

export function pemToSeed(pem: string): Uint8Array {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  let der: Uint8Array;
  try {
    der = unStdB64(body);
  } catch {
    throw new Error("Not a PEM private key.");
  }
  if (der.length !== 48 || PKCS8_ED25519.some((b, i) => der[i] !== b)) throw new Error("Not an ed25519 member key (expected a PKCS#8 PEM from `npm run treasury -- init`).");
  return der.slice(16);
}

// ---------- signed memos ----------

export interface Signed {
  kind: Kind;
  subject: string;
  memberId: string;
  signature: string;
  memo: string;
  bytes: number;
}

export async function signMemo(seed: Uint8Array, treasuryId: string, kind: Kind, fullSubject: string, memberId: string): Promise<Signed> {
  checkSubject(kind, fullSubject);
  if (!MEMBER_ID_RE.test(memberId)) throw new Error("Member id must be 1-32 characters: a-z, 0-9, _ and -.");
  const sig = await ed.signAsync(signedMessage(treasuryId, kind, fullSubject, memberId), seed);
  const subject = shortSubject(kind, fullSubject);
  const memo = `st1 ${kind} ${subject} ${memberId} ${b64u(sig)}`;
  const bytes = enc.encode(memo).length;
  if (bytes > MEMO_MAX_BYTES) throw new Error(`Memo is ${bytes} bytes; Zcash memos hold at most ${MEMO_MAX_BYTES}.`);
  return { kind, subject, memberId, signature: b64u(sig), memo, bytes };
}

export async function verifyMemo(publicKey: string, treasuryId: string, kind: Kind, fullSubject: string, memberId: string, signature: string) {
  try {
    return await ed.verifyAsync(unb64u(signature), signedMessage(treasuryId, kind, fullSubject, memberId), unb64u(publicKey));
  } catch {
    return false;
  }
}

/** ZIP 321 request for one payment carrying the memo, serialized like the treasury's own serializeZip321. */
export function paymentRequest(address: string, memo: string, amount = MEMO_PAYMENT_ZEC): string {
  return `zcash:${address}?amount=${amount}&memo=${b64u(enc.encode(memo))}`;
}

// ---------- budgets ----------

export interface BudgetLine {
  id: string;
  payee: string;
  address: string;
  maxPerPayment: string;
  total: string;
}
export interface Budget {
  treasury: string;
  id: string;
  version?: number;
  supersedes?: string;
  title: string;
  lines: BudgetLine[];
  totalCap: string;
  validUntil: string;
  inferenceCapCents: number;
}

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

export const budgetHash = (b: Budget) => toHex(sha256(enc.encode(`shield-treasury/budget/v1\n${canonicalJson(b)}`)));

const AMOUNT_RE = /^[0-9]+(\.[0-9]{1,8})?$/;
const zat = (s: string) => {
  const [i, f = ""] = s.split(".");
  return BigInt(i) * 100_000_000n + BigInt(f.padEnd(8, "0"));
};

/** Same structural rules as src/budget.ts validateBudget; returns a list of plain-language problems. */
export function budgetProblems(b: Budget): string[] {
  const p: string[] = [];
  if (!b.title.trim()) p.push("Give the budget a title.");
  if (!/^[a-z0-9-]{1,64}$/.test(b.id)) p.push("Budget id: a-z, 0-9 and dashes.");
  if (!b.lines.length) p.push("Add at least one line.");
  const ids = new Set<string>();
  let sum = 0n;
  b.lines.forEach((l, i) => {
    const n = `Line ${i + 1}`;
    if (!/^[a-z0-9-]{1,32}$/.test(l.id)) p.push(`${n}: id must be a-z, 0-9 and dashes.`);
    if (ids.has(l.id)) p.push(`${n}: duplicate id "${l.id}".`);
    ids.add(l.id);
    if (!l.payee.trim()) p.push(`${n}: payee name is empty.`);
    if (!/^utest1[0-9a-z]{20,}$/.test(l.address)) p.push(`${n}: payee address must be a testnet unified address (utest1…).`);
    if (!AMOUNT_RE.test(l.maxPerPayment) || !AMOUNT_RE.test(l.total)) {
      p.push(`${n}: amounts must be numbers like 0.003.`);
      return;
    }
    const per = zat(l.maxPerPayment);
    const tot = zat(l.total);
    if (per <= 0n || tot <= 0n) p.push(`${n}: caps must be above zero.`);
    if (per > tot) p.push(`${n}: the per-payment cap is above the line total.`);
    sum += tot;
  });
  if (!AMOUNT_RE.test(b.totalCap)) p.push("Total cap must be a number like 0.009.");
  else if (sum > zat(b.totalCap)) p.push("Lines add up to more than the total cap.");
  if (Number.isNaN(Date.parse(b.validUntil))) p.push("Pick an expiry date.");
  return p;
}
