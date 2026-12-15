// Review: GitHub recipients in the pump.fun creator-fee split (uncommitted change, 2026-12-15).
// Each test names a finding in docs/review/GITHUB-FEES-REVIEW.md. Nothing touches a network: GitHub is the
// injected `user` lookup and the Solana RPC is a stubbed fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { socialFeePda, Platform, PUMP_FEE_PROGRAM_ID } from "@pump-fun/pump-sdk";
import { validateShares, resolveShares } from "../../src/launch.js";

const pk = () => Keypair.generate().publicKey.toBase58();
const ghAcct = (id) => socialFeePda(String(id), Platform.GitHub).toBase58();
const env = { SOLANA_RPC_URL: "https://rpc.example" };

// getMultipleAccounts stub: `accounts` maps address -> RPC account object (missing = null).
async function withRpc(accounts, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (_u, o) => {
    const p = JSON.parse(o.body).params[0];
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: p.map((a) => accounts[a] ?? null) } }));
  };
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const systemOwned = { data: ["", "base64"], executable: false, lamports: 890_880, owner: "11111111111111111111111111111111", rentEpoch: 0, space: 0 };
const pumpOwned = { data: ["", "base64"], executable: false, lamports: 1_500_000, owner: PUMP_FEE_PROGRAM_ID.toBase58(), rentEpoch: 0, space: 40 };

test("G1: a lamport-only account at a GitHub fee address is not taken for pump.fun's fee account (create_social_fee_pda still runs)", async () => {
  // Anyone can send ~0.0009 SOL to bob's fee address before pump.fun's account exists there (Funded review S3).
  const user = async (_e, login) => ({ id: 202, login });
  const r = await withRpc({ [ghAcct(202)]: systemOwned }, () => resolveShares(env, validateShares([{ github: "bob", bps: 10000 }], pk()), user));
  assert.deepEqual(r.missing, [202], "a System-owned account with no data is not pump.fun's GitHub fee account; the split must create it first");
  // Control: a real pump.fun-owned fee account is left alone.
  const ok = await withRpc({ [ghAcct(202)]: pumpOwned }, () => resolveShares(env, validateShares([{ github: "bob", bps: 10000 }], pk()), user));
  assert.deepEqual(ok.missing, []);
});

test("G2: an entry naming a wallet and a GitHub user that disagree is refused, not silently paid to the GitHub user", async () => {
  const user = async (_e, login) => ({ id: 101, login });
  const wallet = pk(), named = pk();
  const run = () => withRpc({ [ghAcct(101)]: pumpOwned }, () => resolveShares(env, validateShares([{ address: named, github: "alice", bps: 10000 }], wallet), user));
  const got = await run().catch((e) => e);
  assert.ok(got instanceof Error, `the caller named wallet ${named} and @alice for one share; it was resolved to ${got?.shares?.[0]?.address} (alice's fee account) with the wallet dropped`);
});

test("G3: a retried split pins the GitHub id the creator reviewed; a login that now points at another id is refused", async () => {
  // The page's retry sends the build summary back: { address: fee account of id 101, github, githubId: 101, bps }.
  const reviewed = { address: ghAcct(101), github: "alice", githubId: 101, bps: 10000 };
  // Control: same id at retry time -> same fee account.
  const same = await withRpc({ [ghAcct(101)]: pumpOwned }, () => resolveShares(env, validateShares([reviewed], pk()), async (_e, login) => ({ id: 101, login })));
  assert.equal(same.shares[0].address, ghAcct(101));
  // alice renamed, the login was re-registered (or a stale per-isolate cache answered the build): GitHub now says 999.
  const got = await withRpc({}, () => resolveShares(env, validateShares([reviewed], pk()), async (_e, login) => ({ id: 999, login }))).catch((e) => e);
  assert.ok(got instanceof Error, `the creator reviewed and signed for GitHub id 101; the retry built a split paying ${got?.shares?.[0]?.githubId === 999 ? "id 999" : JSON.stringify(got?.shares)} with no sign on the confirm screen (it shows only "@alice")`);
});

test("check: a client-sent githubId never picks the fee account (refused, or the id GitHub returns is used)", async () => {
  const user = async (_e, login) => ({ id: 101, login });
  const r = await withRpc({ [ghAcct(101)]: pumpOwned }, () => resolveShares(env, validateShares([{ github: "alice", githubId: 5, bps: 6000 }, { address: pk(), bps: 4000 }], pk()), user)).catch((e) => e);
  if (r instanceof Error) return;
  assert.equal(r.shares[0].address, ghAcct(101));
  assert.equal(r.shares[0].githubId, 101);
  assert.ok(!r.shares.some((s) => s.address === ghAcct(5)));
});
