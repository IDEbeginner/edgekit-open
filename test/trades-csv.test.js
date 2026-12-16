// Trade export: how each transaction becomes rows, the totals, CSV safety, and the route. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { rows, history } from "../src/history.js";
import { json } from "../src/http.js";

const ctx = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL("../public/tools/trades-csv.js", import.meta.url), "utf8"), ctx);
const T = ctx.module.exports;
const W = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", M = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", M2 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", POOL = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", SOL = "So11111111111111111111111111111111111111112";
const tx = ({ sol = 0, toks = [], fee = 5000, ...x } = {}) => ({ signature: "s1", timestamp: 1797400000, feePayer: W, fee, type: "UNKNOWN", transactionError: null, accountData: [{ account: W, nativeBalanceChange: sol, tokenBalanceChanges: toks.map(([mint, amt]) => ({ userAccount: W, tokenAccount: "t" + mint, mint, rawTokenAmount: { tokenAmount: String(amt), decimals: 5 } })) }], nativeTransfers: [], tokenTransfers: [], ...x });
const brief = (t) => rows(t, W).map((r) => [r.type, r.mint, r.raw, r.sol, r.fee]);

test("buy and sell, with the pool on the other side", () => {
  const buy = tx({ sol: -1_000_005_000, toks: [[M, 700]], nativeTransfers: [{ fromUserAccount: W, toUserAccount: POOL, amount: 1e9 }], tokenTransfers: [{ fromUserAccount: POOL, toUserAccount: W, mint: M }] });
  assert.deepEqual(brief(buy), [["buy", M, "700", "-1000005000", "5000"]]);
  const sell = tx({ sol: 1_999_995_000, toks: [[M, -700]], nativeTransfers: [{ fromUserAccount: POOL, toUserAccount: W, amount: 2e9 }], tokenTransfers: [{ fromUserAccount: W, toUserAccount: POOL, mint: M }] });
  assert.deepEqual(brief(sell), [["sell", M, "-700", "1999995000", "5000"]]);
});
test("transfers: tokens and SOL, in and out; someone else's fee isn't ours", () => {
  assert.deepEqual(brief(tx({ toks: [[M, 5]], feePayer: POOL })), [["received", M, "5", "0", "0"]]);
  assert.deepEqual(brief(tx({ sol: -2_044_280, toks: [[M, -5]] })), [["sent", M, "-5", "-2044280", "5000"]], "recipient's rent");
  assert.deepEqual(brief(tx({ sol: -1_000_005_000, type: "TRANSFER" })), [["sent", null, null, "-1000005000", "5000"]]);
  assert.deepEqual(brief(tx({ sol: 7, type: "TRANSFER", feePayer: POOL })), [["received", null, null, "7", "0"]]);
});
test("coin to coin is 'other', SOL and fee only on the first row so columns add up", () => {
  assert.deepEqual(brief(tx({ sol: -5000, toks: [[M, 9], [M2, -4]] })), [["other", M, "9", "-5000", "5000"], ["other", M2, "-4", "0", "0"]]);
});
test("failed, fee only, untouched, and wrapped SOL counted as SOL", () => {
  assert.deepEqual(brief(tx({ sol: -5000, transactionError: { x: 1 } })), [["failed", null, null, "-5000", "5000"]]);
  assert.deepEqual(brief(tx({ sol: -5000 })), [["fee", null, null, "-5000", "5000"]]);
  assert.deepEqual(brief(tx({ feePayer: POOL })), []);
  assert.deepEqual(brief(tx({ sol: -105000, toks: [[SOL, 100000]] })), [["fee", null, null, "-5000", "5000"]], "wrapping moves nothing");
});
test("csv: exact numbers, names quoted, formulas defused", () => {
  const t = T.csv([{ time: 0, type: "x" }, { time: 1797400000, type: "buy", mint: M, raw: "-1", decimals: 5, sol: "-1000005000", fee: "5000", sig: "s" }].slice(1), { [M]: '=HYPERLINK("a,b")' });
  assert.equal(t.split("\n")[1], `${new Date(1797400000e3).toISOString().slice(0, 19).replace("T", " ")},buy,"'=HYPERLINK(""a,b"")",${M},-0.00001,-1.000005,0.000005,s`);
  assert.equal(T.cell("BONK"), "BONK"); assert.equal(T.text("0", 9), "0"); assert.equal(T.text("12", 0), "12");
});
test("range: whole UTC days, both ends included; backwards refused", () => {
  assert.deepEqual([...T.range("2026-01-01", "2026-01-01")], [1767225600, 1767312000]);
  assert.equal(T.range("2026-01-02", "2026-01-01"), null); assert.equal(T.range("", "2026-01-01"), null);
});
async function call(reply, status = 200, q = "") {
  const real = globalThis.fetch; let asked;
  globalThis.fetch = async (u) => { asked = String(u); return new Response(JSON.stringify(reply), { status }); };
  try { const r = await history({ method: "GET" }, { SOLANA_RPC_URL: "https://x.test/?api-key=SECRET" }, new URL(`http://x/api/history?address=${W}${q}`), { limited: async () => {}, json }); return { b: await r.json(), asked }; } finally { globalThis.fetch = real; }
}
test("route: pages, Helius' 'continue from' answer, the end, and the key never leaks", async () => {
  const sig = "5".repeat(88), one = await call([tx({ sol: -5000 }), { ...tx({ sol: -5000 }), signature: sig }], 200, `&before=${sig}`);
  assert.match(one.asked, new RegExp(`before=${sig}`)); assert.deepEqual([one.b.read, one.b.rows.length, one.b.next], [2, 2, sig]);
  assert.ok(!JSON.stringify(one.b).includes("SECRET"));
  assert.equal((await call({ error: `... \`before\` parameter set to ${sig}.` }, 404)).b.next, sig);
  assert.equal((await call([])).b.next, null);
  await assert.rejects(call({ error: "x" }, 429), (e) => e.status === 429);
  await assert.rejects(call({ error: "x" }, 500), (e) => e.status === 502 && !String(e.detail).includes("SECRET"));
  await assert.rejects(call([], 200, "&before=junk"), (e) => e.status === 400);
});
