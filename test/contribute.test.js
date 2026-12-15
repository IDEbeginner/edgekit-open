import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSuggestion } from "../src/contribute.js";

test("suggestions: checked and trimmed", () => {
  assert.deepEqual(cleanSuggestion({ kind: "tool", title: "  Sniper  ", details: "Buy a coin in its first block.", contact: "" }), { kind: "tool", title: "Sniper", details: "Buy a coin in its first block.", contact: null });
  assert.throws(() => cleanSuggestion({ kind: "spam", title: "abcd", details: "0123456789" }));
  assert.throws(() => cleanSuggestion({ kind: "fix", title: "ab", details: "0123456789" }));
  assert.throws(() => cleanSuggestion({ kind: "fix", title: "abcd", details: "short" }));
  assert.equal(cleanSuggestion({ kind: "other", title: "x".repeat(500), details: "y".repeat(5000) }).title.length, 120);
});
