import { test } from "node:test";
import assert from "node:assert/strict";
import { readable, cleanMessages, ASK_TOOLS } from "../src/ask.js";
import { TOOLS } from "../src/agent/index.js";

test("ask: numbers written out, history checked, only read tools", () => {
  assert.deepEqual(readable([{ mcap: 82940757.5, change: 3.8066, holders: 1200, price: 0.000123456 }]), [{ mcap: "$82.94M", change: "3.81%", holders: 1200, price: "$0.000123" }]);
  assert.throws(() => cleanMessages([{ role: "system", content: "x" }]));
  assert.throws(() => cleanMessages([{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }]));
  assert.equal(cleanMessages([{ role: "user", content: "a".repeat(5000) }])[0].content.length, 1500);
  for (const n of ASK_TOOLS) { assert.ok(TOOLS.has(n), n); assert.equal(TOOLS.get(n).kind, "read", n); }
});
