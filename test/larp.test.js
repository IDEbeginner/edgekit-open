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

import { apiPaths, newestTime, ownership, fairness, proofScore, readInput, handlesIn } from "../src/larp.js";

test("apiPaths: same-site API paths only; no templates, assets, auth or streams", () => {
  const p = apiPaths(`fetch("/api/overview");fetch('/api/stats/');x="/api/user/\${id}";y="/api/login";z="/v1/markets";s="/api/stream";i="/api/logo.png"`);
  assert.deepEqual(p, ["/api/overview", "/api/stats", "/v1/markets"]);
});

test("newestTime: ISO and epoch fields, future ignored", () => {
  const now = Date.parse("2026-12-16T06:00:00Z");
  assert.equal(newestTime('{"a":"2026-12-16T05:00:00Z","b":"2026-12-17T00:00:00Z"}', now), Date.parse("2026-12-16T05:00:00Z"));
  assert.equal(newestTime('{"updatedAt": 1797393600}', now), 1797393600000);
  assert.equal(newestTime('{"n": 5}', now), null);
});

test("ownership: CA on site + creator controls the program = official; X mismatch alone = likely unofficial", () => {
  const mint = "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", dev = "DevBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
  const o = ownership({ mint, coin: { dev }, site: { raw: `CA: ${mint}` }, repos: [], progs: [{ id: "P", upgradeAuthority: dev }] });
  assert.equal(o.label, "OFFICIAL");
  const u = ownership({ mint, coin: { dev, twitter: "https://x.com/fakeproj" }, site: { raw: '<a href="https://x.com/realproj">' }, repos: [], progs: [] });
  assert.equal(u.label, "LIKELY UNOFFICIAL");
  assert.equal(ownership({ mint: null, coin: {}, site: null, repos: [], progs: [] }).label, "NO COIN");
  assert.deepEqual(handlesIn("x.com/intent/tweet twitter.com/Alice"), ["alice"]);
});

test("fairness: authorities and serial devs are sketchy; spread holders and a first-time dev are fair", () => {
  assert.equal(fairness({ mintAuthority: "M", freezeAuthority: null, topHolders: 20 }, 1).label, "SKETCHY");
  assert.equal(fairness({ mintAuthority: null, freezeAuthority: null, topHolders: 30, devBalance: 5 }, 3).label, "NEUTRAL");
  assert.equal(fairness({ mintAuthority: null, freezeAuthority: null, topHolders: 60, devBalance: 1 }, 40).label, "SKETCHY");
  assert.equal(fairness({ mintAuthority: null, freezeAuthority: null, topHolders: 18, devBalance: 0.5 }, 1).label, "FAIR");
});

test("proofScore: points add up from evidence and stay within 0-100", () => {
  const s = proofScore({ repos: [{ name: "a/b", codeFiles: 40, tests: 5, createdVsLaunch: -30, authors: ["a", "b"], commitSpanHours: 500, commitsSinceLaunch: 3 }], origin: null, progs: [{ id: "P", frozen: true }], users: [{ wallets: 5 }], site: { ok: true, signs: ["Solana calls"] }, probes: [{ status: 200, json: true, newest: new Date().toISOString() }], own: { label: "OFFICIAL" } });
  assert.equal(s.score, 100);
  assert.equal(s.label, "Strong proof");
  const z = proofScore({ repos: [{ name: "a/b", fork: true, codeFiles: 0, tests: 0, createdVsLaunch: 2 }], origin: null, progs: [], users: [], site: null, probes: [], own: { label: "LIKELY UNOFFICIAL" } });
  assert.equal(z.score, 0);
});

test("readInput: CA, GitHub, site or X link; junk and local hosts refused", () => {
  assert.ok(readInput("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263").mint);
  assert.equal(readInput("github.com/Squads-Protocol/v4").coin.name, "Squads-Protocol/v4");
  assert.equal(readInput("https://twoagents.chat").coin.website, "https://twoagents.chat/");
  assert.ok(readInput("https://x.com/a/status/123").coin.twitter);
  assert.throws(() => readInput("hello"));
  assert.throws(() => readInput("http://localhost:8787"));
});

import { atomDates } from "../src/larp.js";
test("atomDates: commit dates from GitHub's feed, feed header skipped, oldest first", () => {
  assert.deepEqual(atomDates("<feed><updated>2026-12-16T00:00:00Z</updated><entry><updated>2026-12-12T00:00:00Z</updated></entry><entry><updated>2026-12-10T00:00:00Z</updated></entry></feed>"), ["2026-12-10T00:00:00Z", "2026-12-12T00:00:00Z"]);
});

test("larp: bundle repos kept only when named after the site or coin; in-browser AI and storage signs", async () => {
  const { ownRepos, codeSigns, proofScore } = await import("../src/larp.js");
  const links = [{ owner: "ggml-org", repo: "llama.cpp" }, { owner: "NubsCarson", repo: "weights.sol" }, { owner: "ngxson", repo: "wllama" }];
  assert.deepEqual(ownRepos(links, ["weights", "WEIGHTS", "weights.sol"]).map((g) => g.repo), ["weights.sol"]);
  const s = codeSigns("wllama gguf https://gateway.solanainternet.com/media/x");
  assert.ok(s.includes("in-browser AI (WebGPU/WASM)") && s.includes("on-chain file storage"));
  const p = proofScore({ repos: [], progs: [], users: [], probes: [], own: { label: "UNCONFIRMED" }, onChain: { found: 27, checked: 8, confirmed: 8 } });
  assert.ok(p.parts.some((x) => x.n === 15 && /stored on Solana/.test(x.text)));
});
