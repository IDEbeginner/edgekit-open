// Compare snapshots: CSV parsing, the diff, and the CSV it writes. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { Keypair } from "@solana/web3.js";
import { holdersCsv } from "../src/data.js";

const ctx = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL("../public/tools/snapshot-diff.js", import.meta.url), "utf8"), ctx);
const S = ctx.module.exports;
const k = () => Keypair.generate().publicKey.toBase58();
const snap = (holders, decimals = 6) => S.parse(holdersCsv({ decimals, holders }));
const owners = (l) => [...l].map((x) => x.owner);

test("parse reads exactly what Holder snapshot writes, labels with commas included", () => {
  const a = k(), m = snap([{ owner: a, amount: "1500000", pct: 1.5, label: 'Pool, "big"' }, { owner: k(), amount: "1", pct: null, label: null }]);
  assert.equal(m.size, 2); assert.equal(S.exact(m.get(a).amount), "1.5"); assert.match(m.get(a).label, /Pool/);
  assert.equal(S.exact([...m.values()][1].amount), "0.000001");
});
test("parse refuses other files and broken lines", () => {
  assert.throws(() => S.parse("a,b\n1,2"), /isn't a CSV from Holder snapshot/);
  assert.throws(() => S.parse("owner,amount,percent,label\nnope,1,,"), /Line 2/);
  assert.throws(() => S.parse(`owner,amount,percent,label\n${k()},-5,,`), /Line 2/);
  assert.throws(() => S.parse("owner,amount,percent,label\n"), /no holders/);
});
test("diff sorts every wallet into one group, leaves pools out, biggest change first", () => {
  const [a, b, c, d, e, f, pool] = Array.from({ length: 7 }, k), h = (owner, amount, label = null) => ({ owner, amount: String(amount), pct: 1, label });
  const r = S.diff(snap([h(a, 10), h(b, 10), h(c, 10), h(d, 10), h(f, 90), h(pool, 500, "PumpSwap pool")]), snap([h(a, 10), h(b, 25), h(c, 4), h(e, 7), h(pool, 900, "PumpSwap pool")]));
  assert.deepEqual(owners(r.same), [a]); assert.deepEqual(owners(r.added), [b]); assert.deepEqual(owners(r.reduced), [c]);
  assert.deepEqual(owners(r.left), [f, d]); assert.deepEqual(owners(r.joined), [e]);
  assert.deepEqual([r.before, r.after, r.stayed], [5, 4, 3]); assert.deepEqual(owners(r.kept).sort(), [a, b].sort());
});
test("diff compares amounts past 2^53 exactly", () => {
  const a = k(), r = S.diff(snap([{ owner: a, amount: "90071992547409930", pct: 1 }]), snap([{ owner: a, amount: "90071992547409931", pct: 1 }]));
  assert.equal(r.added.length, 1); assert.equal(S.exact(r.added[0].change), "0.000001");
});
test("csv lists every change with exact amounts", () => {
  const a = k(), b = k(), t = S.csv(S.diff(snap([{ owner: a, amount: "2500000", pct: 1 }]), snap([{ owner: b, amount: "1", pct: 1 }])));
  assert.equal(t, `owner,status,before,after,change\n${b},joined,0,0.000001,0.000001\n${a},left,2.5,0,-2.5\n`);
});
