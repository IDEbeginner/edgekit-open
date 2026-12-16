// LARP check: link parsing, code signs and verdict parsing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { githubLinks, codeSigns, parseAudit } from "../src/larp.js";

test("githubLinks: repos first, profiles kept, GitHub's own pages and duplicates dropped", () => {
  const l = githubLinks("see https://github.com/alice and https://github.com/bob/tool.git, https://github.com/features, https://www.github.com/Bob/tool");
  assert.deepEqual(l, [{ owner: "bob", repo: "tool" }, { owner: "alice", repo: null }]);
});

test("codeSigns spots wallet, Solana, Anchor and AI code", () => {
  const s = codeSigns('import {useWallet} from "@solana/wallet-adapter-react"; new Connection(u); program.coder.instruction; fetch("https://api.openai.com")');
  for (const k of ["wallet connect code", "Solana calls", "program client code (Anchor/IDL)", "AI model calls"]) assert.ok(s.includes(k), k);
  assert.deepEqual(codeSigns("<p>hello</p>"), []);
});

test("parseAudit: valid verdicts only, statuses forced into the four, fences ok", () => {
  const a = parseAudit('```json\n{"verdict":"likely larp","oneLine":"x","claims":[{"claim":"AI agent","source":"tweet","status":"maybe","evidence":"no repo"}],"good":[],"concerns":["repo made after launch"]}\n```');
  assert.equal(a.verdict, "LIKELY LARP");
  assert.equal(a.claims[0].status, "not found");
  assert.deepEqual(a.concerns, ["repo made after launch"]);
  assert.equal(parseAudit('{"verdict":"TOTALLY LEGIT"}'), null);
  assert.equal(parseAudit("no json"), null);
});
