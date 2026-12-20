// Signed member messages carried in shielded memos: votes, pause (freeze), confirm, lift, objection.
//
// A shielded payment does not reveal its sender, not even to the recipient, so the treasury cannot
// tell which member sent a memo from the transaction itself. Each member signs the message with an
// ed25519 key registered in the treasury config. The memo text is:
//
//   st1 <kind> <subject> <member id> <signature, base64url>
//
// kind     yes | no          a vote on a budget; subject = first 16 hex of the budget hash
//          freeze            temporary PAUSE by one member (auto-expires); subject = a short reason slug
//          confirm           make a pause indefinite (needs quorum); subject = first 16 hex of the freeze txid
//          lift              end a pause early (needs quorum); subject = first 16 hex of the freeze txid
//          object            object to a large queued payment; subject = first 16 hex of the invoice hash
//
// The signature covers the treasury id, the kind, the FULL subject (whole budget hash, whole freeze
// txid, whole invoice hash; the slug for a freeze) and the member id, so a memo cannot be replayed
// for another treasury, another budget, another invoice, or another member.

import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type { Member } from "./budget.js";

export type Kind = "yes" | "no" | "freeze" | "confirm" | "lift" | "object";
export type Choice = "yes" | "no";
export const MEMO_PREFIX = "st1";

export interface SignedMemo {
  kind: Kind;
  /** As written in the memo: 16 hex chars, or a slug for a freeze. */
  subject: string;
  memberId: string;
  signature: string;
}

export const signedMessage = (treasuryId: string, kind: Kind, fullSubject: string, memberId: string) =>
  Buffer.from(`shield-treasury/v1|${treasuryId}|${kind}|${fullSubject}|${memberId}`, "utf8");

const shortSubject = (kind: Kind, full: string) => (kind === "freeze" ? full : full.slice(0, 16));

/** New member key pair. Private key as PKCS#8 PEM (kept locally, never committed); public key as base64url raw 32 bytes. */
export function newMemberKey(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKey: rawPublic(publicKey) };
}

export function rawPublic(k: KeyObject): string {
  const der = k.export({ type: "spki", format: "der" }) as Buffer;
  return der.subarray(der.length - 32).toString("base64url");
}

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
export const publicKeyObject = (raw: string) => createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(raw, "base64url")]), format: "der", type: "spki" });

export function signMemo(privatePem: string, treasuryId: string, kind: Kind, fullSubject: string, memberId: string): SignedMemo {
  if (kind === "freeze" && !/^[a-z0-9-]{1,40}$/.test(fullSubject)) throw new Error("freeze reason must be a slug: a-z 0-9 - (max 40)");
  if (kind !== "freeze" && !/^[0-9a-f]{16,}$/.test(fullSubject)) throw new Error(`${kind} subject must be a hex hash`);
  const sig = sign(null, signedMessage(treasuryId, kind, fullSubject, memberId), createPrivateKey(privatePem));
  return { kind, subject: shortSubject(kind, fullSubject), memberId, signature: sig.toString("base64url") };
}

/** Back-compat helper for votes. */
export const signBallot = (pem: string, treasuryId: string, budgetHash: string, memberId: string, choice: Choice) => signMemo(pem, treasuryId, choice, budgetHash, memberId);

export const encodeMemoText = (m: SignedMemo) => `${MEMO_PREFIX} ${m.kind} ${m.subject} ${m.memberId} ${m.signature}`;

/** Parse a memo into a signed member message, or undefined if it is not one (ordinary deposits are not). Never throws. */
export function parseSignedMemo(memo: string | undefined): SignedMemo | undefined {
  if (!memo) return undefined;
  const m = /^st1 (yes|no|freeze|confirm|lift|object) ([a-z0-9-]{1,40}) ([a-z0-9_-]{1,32}) ([A-Za-z0-9_-]{86})$/.exec(memo.trim());
  if (!m) return undefined;
  const kind = m[1] as Kind;
  if (kind !== "freeze" && !/^[0-9a-f]{16}$/.test(m[2])) return undefined;
  return { kind, subject: m[2], memberId: m[3], signature: m[4] };
}

/** Check the signature against the registered member key and the full subject the verifier expects. */
export function verifySignedMemo(s: SignedMemo, member: Member | undefined, treasuryId: string, fullSubject: string): boolean {
  if (!member || member.id !== s.memberId) return false;
  if (s.subject !== shortSubject(s.kind, fullSubject)) return false;
  try {
    return verify(null, signedMessage(treasuryId, s.kind, fullSubject, s.memberId), publicKeyObject(member.publicKey), Buffer.from(s.signature, "base64url"));
  } catch {
    return false;
  }
}
