// Take-profit planner maths. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL("../public/tools/exit-plan.js", import.meta.url), "utf8"), ctx);
const { initialBack, plan } = ctx.module.exports;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ~ ${b}`);

test("initialBack: share to sell, fees included", () => {
  near(initialBack({ cost: 1, worth: 2 }).pct, 50);
  const r = initialBack({ cost: 1, worth: 4, off: 20 });
  near(r.pct, 31.25); near((r.pct / 100) * 4 * 0.8, 1);
});
test("initialBack: says how short a losing bag is, refuses junk", () => {
  const r = initialBack({ cost: 2, worth: 2, off: 10 });
  assert.equal(r.pct, null); near(r.short, 0.2);
  for (const bad of [{ cost: 0, worth: 1 }, { cost: 1, worth: null }, { cost: 1, worth: 1, off: 100 }, { cost: 1, worth: 1, off: -1 }]) assert.equal(initialBack(bad), null);
});
test("plan: sorted by x, banked and locked add up", () => {
  const p = plan({ cost: 1, steps: [{ x: 5, pct: 25 }, { x: 2, pct: 50 }] });
  assert.deepEqual([...p.rows].map((r) => r.x), [2, 5]);
  near(p.rows[0].banked, 1); near(p.rows[0].locked, 0); near(p.banked, 2.25); near(p.locked, 1.25);
  assert.equal(p.left, 25); assert.equal(p.paidAt, 2);
});
test("plan: selling everything at 1x costs the fee; cost not returned is said", () => {
  const p = plan({ cost: 10, off: 2, steps: [{ x: 1, pct: 100 }] });
  near(p.locked, -0.2); assert.equal(p.paidAt, null); assert.equal(p.left, 0);
});
test("plan: refuses more than 100%, empty and zero steps", () => {
  assert.equal(plan({ cost: 1, steps: [{ x: 2, pct: 60 }, { x: 3, pct: 41 }] }), null);
  assert.equal(plan({ cost: 1, steps: [] }), null);
  assert.equal(plan({ cost: 1, steps: [{ x: 0, pct: 10 }] }), null);
  assert.equal(plan({ cost: 1, steps: [{ x: 2, pct: null }] }), null);
  assert.ok(plan({ cost: 1, steps: [{ x: 2, pct: 33.3 }, { x: 3, pct: 33.3 }, { x: 4, pct: 33.4 }] }));
});
