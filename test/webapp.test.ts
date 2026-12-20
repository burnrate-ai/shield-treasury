// The member app (web/app/core.ts) must produce memos the treasury accepts: same canonical bytes,
// same signature, a ZIP 321 request the treasury's strict parser reads back, a QR that decodes to
// that request, and a ballot that deriveState counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import qrcode from "qrcode-generator";
import * as jsqrMod from "jsqr";
import * as web from "../web/app/core.js";
import { signMemo as cliSign, encodeMemoText, parseSignedMemo, verifySignedMemo } from "../src/ballot.js";
import { budgetHash, type Budget, type TreasuryConfig } from "../src/budget.js";
import { deriveState } from "../src/tally.js";
import { parseZip321, memoText } from "../vendor/shield-zcash/src/zip321.js";
import type { ReceivedOutput } from "../vendor/shield-zcash/src/wallet.js";

const jsQR = ((jsqrMod as any).default?.default ?? (jsqrMod as any).default ?? jsqrMod) as (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
const cfg = JSON.parse(readFileSync("treasury/treasury.json", "utf8")) as TreasuryConfig & { address: string };
const v1 = JSON.parse(readFileSync("treasury/budget-v1.json", "utf8")) as Budget;
const v2 = JSON.parse(readFileSync("treasury/budget-v2.json", "utf8")) as Budget;

function decodeQr(uri: string): string | undefined {
  const qr = qrcode(0, "M");
  qr.addData(uri, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const cell = 4;
  const margin = 4;
  const size = (n + margin * 2) * cell;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c))
        for (let y = 0; y < cell; y++)
          for (let x = 0; x < cell; x++) {
            const i = (((r + margin) * cell + y) * size + (c + margin) * cell + x) * 4;
            px[i] = px[i + 1] = px[i + 2] = 0;
          }
  return jsQR(px, size, size)?.data;
}

test("web budget hash equals the treasury's budget hash", () => {
  for (const b of [v1, v2]) assert.equal(web.budgetHash(b as web.Budget), budgetHash(b));
  assert.deepEqual(web.budgetProblems(v1 as web.Budget), []);
});

test("web ballot: same signature as the CLI, verifies, parses, and survives ZIP 321 + QR", async () => {
  const seed = web.newSeed();
  const pem = web.seedToPem(seed);
  assert.deepEqual(web.pemToSeed(pem), seed);
  const pub = await web.publicKeyOf(seed);
  const member = { id: "dana", name: "Dana", publicKey: pub };
  const full = budgetHash(v1);

  const s = await web.signMemo(seed, cfg.id, "yes", full, "dana");
  // ed25519 is deterministic: the CLI signing with the same key (as PEM) must give the same memo.
  assert.equal(s.memo, encodeMemoText(cliSign(pem, cfg.id, "yes", full, "dana")));
  const parsed = parseSignedMemo(s.memo);
  assert.ok(parsed);
  assert.equal(verifySignedMemo(parsed, member, cfg.id, full), true);
  assert.equal(verifySignedMemo(parsed, member, cfg.id, budgetHash(v2)), false);
  assert.ok(s.bytes <= 512);

  const uri = web.paymentRequest(cfg.address, s.memo);
  const [p] = parseZip321(uri, { network: "test" });
  assert.equal(p.address.encoded, cfg.address);
  assert.equal(p.amount, 1000n);
  assert.equal(memoText(p.memo), s.memo);

  assert.equal(decodeQr(uri), uri);

  // The treasury's tally counts it once the member's key is registered.
  const cfg2 = { ...cfg, members: [...cfg.members, member] };
  const out: ReceivedOutput = { txid: "ab".repeat(32), index: 0, minedHeight: 100, valueZat: 1000n, memo: memoText(p.memo) };
  const st = deriveState(cfg2, [v1, v2], [out], [], 110);
  assert.equal(st.records[0].status, "counted");
  assert.equal(st.budgets.find((b) => b.budgetHash === full)!.voters.dana, "yes");
  // Unregistered key: reported, never counted.
  assert.equal(deriveState(cfg, [v1, v2], [out], [], 110).records[0].status, "unknown_member");
});

test("web pause and objection memos verify with the treasury's code", async () => {
  const seed = web.newSeed();
  const member = { id: "dana", name: "Dana", publicKey: await web.publicKeyOf(seed) };
  const reason = web.slugify("Vendor invoice looks wrong!");
  assert.equal(reason, "vendor-invoice-looks-wrong");
  const f = await web.signMemo(seed, cfg.id, "freeze", reason, "dana");
  assert.equal(verifySignedMemo(parseSignedMemo(f.memo)!, member, cfg.id, reason), true);
  const inv = "c9c35dba99dc966a077e901c01987b7368143348b0b2c6b55788fad00d9a329c";
  const o = await web.signMemo(seed, cfg.id, "object", inv, "dana");
  assert.equal(verifySignedMemo(parseSignedMemo(o.memo)!, member, cfg.id, inv), true);
  assert.throws(() => web.checkSubject("freeze", "Not A Slug"));
});
