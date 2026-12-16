import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSuggestion } from "../src/contribute.js";

test("suggestions: checked and trimmed", () => {
  assert.deepEqual(cleanSuggestion({ kind: "tool", title: "  Sniper  ", details: "Buy a coin in its first block.", contact: "" }), { kind: "tool", title: "Sniper", details: "Buy a coin in its first block.", contact: null, wallet: null });
  assert.throws(() => cleanSuggestion({ kind: "spam", title: "abcd", details: "0123456789" }));
  assert.throws(() => cleanSuggestion({ kind: "fix", title: "ab", details: "0123456789" }));
  assert.throws(() => cleanSuggestion({ kind: "fix", title: "abcd", details: "short" }));
  assert.equal(cleanSuggestion({ kind: "other", title: "x".repeat(500), details: "y".repeat(5000) }).title.length, 120);
});

test("suggestions: payout wallet is optional but must look like a Solana address", () => {
  const w = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  assert.equal(cleanSuggestion({ kind: "tool", title: "abcd", details: "0123456789", wallet: ` ${w} ` }).wallet, w);
  assert.throws(() => cleanSuggestion({ kind: "tool", title: "abcd", details: "0123456789", wallet: "not-a-wallet" }));
});
