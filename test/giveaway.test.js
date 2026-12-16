// Fair giveaway: the draw is repeatable, covers every rule, is fair enough, and the block route handles skipped slots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { Keypair } from "@solana/web3.js";
import { draw } from "../src/draw.js";
import { json } from "../src/http.js";

const ctx = { module: { exports: {} }, crypto: globalThis.crypto, TextEncoder };
vm.runInNewContext(readFileSync(new URL("../public/tools/giveaway.js", import.meta.url), "utf8"), ctx);
const G = ctx.module.exports;
const ks = Array.from({ length: 12 }, () => Keypair.generate().publicKey.toBase58());
const make = (o = {}) => ({ mode: "equal", winners: 3, slot: 1000, entries: G.tidy(ks.map((k, i) => [k, String(i + 1)])), ...o });

test("hash: list order doesn't matter; every rule and entry does", async () => {
  const h = await G.lockHash(make());
  assert.equal(await G.lockHash(make({ entries: G.tidy([...ks].reverse().map((k) => [k, "5"])) })), h, "equal odds ignore weights");
  for (const o of [{ winners: 4 }, { slot: 1001 }, { mode: "weighted" }, { entries: make().entries.slice(1) }]) assert.notEqual(await G.lockHash(make(o)), h);
  const body = ["edgekit-draw-v1", "mode=equal", "winners=3", "slot=1000", ...[...ks].sort().map((k) => `${k},1`)].join("\n");
  assert.equal(h, createHash("sha256").update(body).digest("hex"), "anyone can redo it outside this page");
});
test("pick: same inputs, same winners; another block, other winners; nobody wins twice", async () => {
  const d = make({ winners: 11 }), h = await G.lockHash(d), a = [...(await G.pick(h, "blockA", d))];
  assert.deepEqual([...(await G.pick(h, "blockA", d))], a); assert.notDeepEqual([...(await G.pick(h, "blockB", d))], a);
  assert.equal(new Set(a).size, 11); assert.ok(a.every((x) => ks.includes(x)));
});
test("pick: odds are even, or follow the coins held", async () => {
  const runs = 3000, entries = G.tidy([[ks[0], "1"], [ks[1], "3"]]), count = { equal: 0, weighted: 0 };
  for (const mode of ["equal", "weighted"]) for (let i = 0; i < runs; i++) if ((await G.pick("fixed", `b${i}`, { mode, winners: 1, entries }))[0] === ks[1]) count[mode]++;
  assert.ok(Math.abs(count.equal / runs - 0.5) < 0.04, String(count.equal)); assert.ok(Math.abs(count.weighted / runs - 0.75) < 0.04, String(count.weighted));
});
test("tidy: duplicates and zero weights don't buy extra chances", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(G.tidy([[ks[0], "1"], [ks[0], "9"], [ks[1], "0"]]))), [[ks[0], "1"]]);
});
test("file: round-trips; junk, bad addresses and impossible winners are refused", async () => {
  const d = make(), h = await G.lockHash(d), back = G.parse(G.file(d, h));
  assert.equal(await G.lockHash(back), h);
  for (const bad of ["{", "{}", JSON.stringify({ ...JSON.parse(G.file(d, h)), winners: 12 }), JSON.stringify({ ...JSON.parse(G.file(d, h)), entries: [["<img>", "1"], [ks[0], "1"]] }), JSON.stringify({ ...JSON.parse(G.file(d, h)), slot: "1" })]) assert.throws(() => G.parse(bad));
});
async function call(q, answers) {
  const real = globalThis.fetch;
  globalThis.fetch = async (_u, i) => { const { method, params } = JSON.parse(i.body); return new Response(JSON.stringify({ result: answers[method](params) })); };
  try { return await (await draw({ method: "GET" }, { SOLANA_RPC_URL: "http://rpc.test" }, new URL("http://x/api/draw" + q), { limited: async () => {}, json })).json(); } finally { globalThis.fetch = real; }
}
test("route: current slot, not there yet, skipped slot uses the next block, bad slot", async () => {
  assert.deepEqual(await call("", { getSlot: () => 50 }), { slot: 50 });
  assert.equal((await call("?slot=60", { getSlot: () => 50 })).pending, true);
  assert.equal((await call("?slot=50", { getSlot: () => 50, getBlocksWithLimit: () => [] })).pending, true, "skipped and nothing after it yet");
  const r = await call("?slot=40", { getSlot: () => 50, getBlocksWithLimit: ([s, n]) => { assert.deepEqual([s, n], [40, 1]); return [42]; }, getBlock: ([b]) => ({ blockhash: "H" + b, blockTime: 7 }) });
  assert.deepEqual(r, { slot: 40, block: 42, blockhash: "H42", time: 7 });
  for (const q of ["?slot=", "?slot=0", "?slot=-1", "?slot=1e3", "?slot=x"]) await assert.rejects(call(q, {}), (e) => e.status === 400);
});
