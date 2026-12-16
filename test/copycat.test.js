// Copycat check: look-alike tickers, what counts as a match, ranking, and the route on fake coin lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { key, same, copycat } from "../src/copycat.js";
import { json } from "../src/http.js";

const k = () => Keypair.generate().publicKey.toBase58();

test("key: case, $, spaces, accents of form and look-alike letters", () => {
  assert.equal(key("$PEPE "), "pepe"); assert.equal(key("РЕРЕ"), "pepe", "Cyrillic"); assert.equal(key("ＷＩＦ"), "wif", "full width");
  assert.equal(key("dog wif-hat"), "dogwifhat"); assert.equal(key("狗"), "狗"); assert.equal(key("🐶"), ""); assert.equal(key(null), "");
});
test("same: ticker or name must match whole; other chains dropped; lists merged by mint", () => {
  const [a, b, c, d] = [k(), k(), k(), k()];
  const r = same([
    { mint: a, symbol: "WIF", name: "dogwifhat", liquidity: 5 }, { mint: b, symbol: "Wif", name: "other", liquidity: 90, holders: 3 }, { mint: c, symbol: "WIFE", name: "wife" },
    { mint: d, symbol: "HAT", name: "dog wif hat" }, { mint: "0x74BE72AFFAFbC8de30F0C11247814036314D625f", symbol: "WIF", name: "x" }, { mint: a, symbol: "WIF", name: "dogwifhat", liquidity: null, holders: 700 },
  ], { mint: a, symbol: "WIF", name: "dogwifhat" });
  assert.deepEqual(r.rows.map((x) => [x.mint, x.match, x.liquidity ?? null]), [[b, "ticker", 90], [a, "both", 5], [d, "name", null]]);
  assert.equal(r.liquid, b); assert.equal(r.held, a);
});
test("same: place by launch date; a symbol made only of emoji never matches everything", () => {
  const [a, b, c] = [k(), k(), k()], day = (n) => new Date(Date.UTC(2026, 0, n)).toISOString();
  const r = same([{ mint: a, symbol: "X", created: day(3) }, { mint: b, symbol: "x", created: day(1) }, { mint: c, symbol: "X" }], { mint: a, symbol: "X", name: "" });
  assert.equal(r.oldest, b); assert.deepEqual(r.place, { n: 2, of: 2, afterFirst: 2 * 86_400_000 });
  assert.equal(same([{ mint: a, symbol: "🐶" }, { mint: b, symbol: "🐱" }], { mint: null, symbol: "🐶", name: "dog" }).rows.length, 0);
});
async function call(q, pump, jup) {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => { const v = String(u).includes("pump.fun") ? pump : jup; if (!v) return new Response("no", { status: 500 }); return new Response(JSON.stringify(v)); };
  try { const url = new URL(`http://x/api/copycat?q=${encodeURIComponent(q)}`); return await (await copycat({ method: "GET" }, {}, url, { limited: async () => {}, json })).json(); } finally { globalThis.fetch = real; }
}
test("route: ticker search merges both lists, Jupiter's numbers win, one list down is said", async () => {
  const m = k(), n = k(), pump = [{ mint: m, name: "Penguin", symbol: "PENGUIN", usd_market_cap: 9e9, canonical_pool_liquidity_usd: 10, created_timestamp: 1768587795000 }], jup = [{ id: m, name: "Penguin", symbol: "PENGUIN", liquidity: 72000, holderCount: 38000, mcap: 800000 }, { id: n, name: "PENGUIN", symbol: "PNG", liquidity: 1 }];
  const r = await call("$penguin", pump, jup);
  assert.equal(r.total, 2); assert.equal(r.rows[0].mint, m); assert.equal(r.rows[0].liquidity, 72000); assert.equal(r.rows[0].mcap, 800000); assert.equal(r.rows[0].created, "2026-01-16T18:23:15.000Z"); assert.equal(r.partial, false);
  const half = await call("penguin", pump, null);
  assert.equal(half.partial, true); assert.equal(half.rows[0].liquidity, 10);
  await assert.rejects(call("penguin", null, null), (e) => e.status === 502);
  await assert.rejects(call("$", pump, jup), (e) => e.status === 400);
});
