// Holder overlap: who counts, shares, ranking and the CSV. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL("../public/tools/holder-overlap.js", import.meta.url), "utf8"), ctx);
const { overlap, csv, text } = ctx.module.exports;
const snap = (supply, rows) => ({ supply: String(supply), holders: rows.map(([owner, amount, label = null]) => ({ owner, amount: String(amount), label })) });

test("overlap: shared wallets only, pools left out, biggest first", () => {
  const r = overlap(snap(1000, [["pool", 500, "PumpSwap pool"], ["w1", 100], ["w2", 50], ["w3", 10]]), snap(2000, [["w3", 900], ["pool", 600, "Program account"], ["w1", 100], ["w9", 1]]));
  assert.deepEqual([...r.both].map((x) => [x.owner, x.pa, x.pb]), [["w3", 1, 45], ["w1", 10, 5]]);
  assert.deepEqual([r.countA, r.countB, r.ofA, r.ofB, r.shareA, r.shareB, r.top20], [3, 3, 66.6, 66.6, 11, 50, 2]);
});
test("overlap: top 20 counts only wallets in both top 20s", () => {
  const a = Array.from({ length: 30 }, (_, i) => [`w${i}`, 100 - i]), b = [...a].reverse().map(([o], i) => [o, 100 - i]);
  const r = overlap(snap(10_000, a), snap(10_000, b));
  assert.equal(r.both.length, 30); assert.equal(r.top20, 10);
});
test("overlap: none shared, empty coin and zero supply don't break", () => {
  const r = overlap(snap(0, []), snap(5, [["x", 5]]));
  assert.deepEqual([r.both.length, r.ofA, r.ofB, r.shareA, r.shareB], [0, 0, 0, null, 0]);
});
test("csv keeps exact amounts at each coin's decimals", () => {
  assert.equal(text("5", 6), "0.000005"); assert.equal(text("12", 0), "12"); assert.equal(text("1500000", 6), "1.5");
  assert.equal(csv(overlap(snap(1e9, [["w", "90071992547409931"]]), snap(100, [["w", 7]])), 6, 0).split("\n")[1].split(",")[1], "90071992547.409931");
});
