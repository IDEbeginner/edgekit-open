// Review: GitHub fees lookup + push (`POST /api/launch/github`, uncommitted change, 2026-12-15).
// Each test names a finding in docs/review/GITHUB-PUSH-REVIEW.md. Nothing touches a network: the Solana RPC,
// GitHub and Jupiter are a stubbed fetch, and the pump SDK's chain readers are stubbed on OnlinePumpSdk.prototype.
// SharingConfig fixtures copy the mainnet shape: 1024 bytes, vec length at 76, shareholders from 80, and bytes past
// the vec left as they were (mainnet config 12e4KVxWLAMF1vxBv6in3iTpXN37FkbEy71AL3iazVPD is one such account).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { socialFeePda, Platform, PUMP_FEE_PROGRAM_ID, PUMP_SDK, OnlinePumpSdk, feeSharingConfigPda, bondingCurvePda } from "@pump-fun/pump-sdk";
import bs58pkg from "bs58";
import BN from "bn.js";
import { launch, shareholderOffset, readShare } from "../../src/launch.js";
import { json, body } from "../../src/http.js";

const bs58 = bs58pkg.default || bs58pkg;
const SOL = "So11111111111111111111111111111111111111112", USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const pk = () => Keypair.generate().publicKey.toBase58();
const ghAcct = (id) => socialFeePda(String(id), Platform.GitHub).toBase58();
const env = { SOLANA_RPC_URL: "https://rpc.example" };

// A SharingConfig as the pump fee program stores it. `stale` = shareholder slots past the vec length, left over
// from an earlier, longer list (the program does not zero them; see the report for the mainnet count).
function config({ mint, shareholders, stale = [], status = 1, version = 1 }) {
  const d = Buffer.alloc(1024);
  Buffer.from([216, 74, 9, 0, 56, 140, 93, 75]).copy(d, 0);
  d[8] = 254; d[9] = version; d[10] = status;
  new PublicKey(mint).toBuffer().copy(d, 11);
  d.writeUInt32LE(shareholders.length, 76);
  [...shareholders, ...stale].forEach(([a, bps], i) => { new PublicKey(a).toBuffer().copy(d, 80 + 34 * i); d.writeUInt16LE(bps, 112 + 34 * i); });
  return d;
}

// World: { configs: [{ mint, data, quote, fee }], tokens: [parsed token accounts], meta: [jupiter rows], lamports }
let world = null;
const real = { fetch: globalThis.fetch, fbc: OnlinePumpSdk.prototype.fetchBondingCurve, mdf: OnlinePumpSdk.prototype.getMinimumDistributableFee, bdi: OnlinePumpSdk.prototype.buildDistributeCreatorFeesInstructions, dbc: PUMP_SDK.decodeBondingCurve };
after(() => { globalThis.fetch = real.fetch; Object.assign(OnlinePumpSdk.prototype, { fetchBondingCurve: real.fbc, getMinimumDistributableFee: real.mdf, buildDistributeCreatorFeesInstructions: real.bdi }); PUMP_SDK.decodeBondingCurve = real.dbc; });
const rpcResult = (method, params) => {
  switch (method) {
    case "getAccountInfo": return { context: { slot: 1 }, value: { owner: PUMP_FEE_PROGRAM_ID.toBase58(), lamports: world.lamports ?? 2_136_720, data: [Buffer.alloc(179).toString("base64"), "base64"], executable: false, rentEpoch: 0 } };
    case "getTokenAccountsByOwner": return { context: { slot: 1 }, value: params[1].programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ? world.tokens || [] : [] };
    // The route reads [sharing config, bonding curve] for one coin; the curve's bytes carry the mint so the stubbed decoder finds its quote.
    case "getMultipleAccounts": return { context: { slot: 1 }, value: params[0].map((a) => { const c = world.configs.find((x) => feeSharingConfigPda(new PublicKey(x.mint)).toBase58() === a); if (c) return { owner: PUMP_FEE_PROGRAM_ID.toBase58(), lamports: 1, data: [c.data.toString("base64"), "base64"], executable: false, rentEpoch: 0 }; const b = world.configs.find((x) => bondingCurvePda(new PublicKey(x.mint)).toBase58() === a); return b ? { owner: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", lamports: 1, data: [new PublicKey(b.mint).toBuffer().toString("base64"), "base64"], executable: false, rentEpoch: 0 } : null; }) };
    case "getMinimumBalanceForRentExemption": return (params[0] + 128) * 6960;
    case "getProgramAccounts": {
      const { dataSlice, filters } = params[1];
      return world.configs.filter((c) => filters.every(({ memcmp: m }) => { const want = Buffer.from(bs58.decode(m.bytes)); return c.data.subarray(m.offset, m.offset + want.length).equals(want); }))
        .map((c) => ({ pubkey: feeSharingConfigPda(new PublicKey(c.mint)).toBase58(), account: { data: [c.data.subarray(dataSlice.offset, dataSlice.offset + dataSlice.length).toString("base64"), "base64"], owner: PUMP_FEE_PROGRAM_ID.toBase58() } }));
    }
    case "getLatestBlockhash": return { context: { slot: 1 }, value: { blockhash: world.hash, lastValidBlockHeight: 1 } };
    case "getBalance": return { context: { slot: 1 }, value: 10_000_000_000 };
    case "simulateTransaction": return { context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 30_000, accounts: [{ lamports: 10_000_000_000 - (world.simCost ?? 5000), owner: "11111111111111111111111111111111", data: ["", "base64"], executable: false, rentEpoch: 0 }] } };
    default: throw new Error("unstubbed rpc " + method);
  }
};
function stub(w) {
  world = { hash: pk(), ...w };
  globalThis.fetch = async (u, o) => {
    u = String(u);
    if (u.startsWith("https://api.github.com/users/")) { const login = decodeURIComponent(u.split("/").pop()); return new Response(JSON.stringify({ type: "User", id: world.ghId, login })); }
    if (u.startsWith("https://api.jup.ag/")) return new Response(JSON.stringify(world.meta || []));
    const { method, params } = JSON.parse(o.body);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: rpcResult(method, params) }));
  };
  const byMint = (m) => world.configs.find((c) => c.mint === m.toBase58());
  OnlinePumpSdk.prototype.fetchBondingCurve = async (m) => ({ quoteMint: new PublicKey(byMint(m)?.quote || PublicKey.default) });
  PUMP_SDK.decodeBondingCurve = (info) => ({ quoteMint: new PublicKey(byMint(new PublicKey(info.data.subarray(0, 32)))?.quote || PublicKey.default) });
  OnlinePumpSdk.prototype.getMinimumDistributableFee = async (m) => byMint(m).fee;
  // Same shape as the SDK: the full config is decoded and its *real* shareholders are the remaining accounts.
  OnlinePumpSdk.prototype.buildDistributeCreatorFeesInstructions = async (m, opts) => {
    const c = byMint(m), sharingConfig = PUMP_SDK.decodeSharingConfig({ data: c.data }), sharingConfigAddress = feeSharingConfigPda(m);
    const ix = !c.quote || c.quote === SOL
      ? await PUMP_SDK.distributeCreatorFees({ mint: m, sharingConfig, sharingConfigAddress })
      : await PUMP_SDK.distributeCreatorFeesV2({ mint: m, sharingConfig, sharingConfigAddress, quoteMint: new PublicKey(c.quote), payer: opts.payer, shouldInitializeAta: true });
    return { instructions: [ix], isGraduated: false, sweepCount: 0 };
  };
}
async function route(b) {
  const url = new URL("https://edgekit.test/api/launch/github");
  const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  try { return await (await launch(req, env, url, { body, limited: async () => {}, refuseBlocked: () => {}, json })).json(); }
  catch (e) { return { error: e.message, status: e.status }; }
}
const fee = (lamports, ok = true) => ({ minimumRequired: new BN(0), distributableFees: new BN(lamports), canDistribute: ok, isGraduated: false, feesQuoteMint: new PublicKey(SOL) });

test("P1: a shareholder slot past the vec length (left over from an earlier split) is not read as a share", async () => {
  const P = ghAcct(50898183), other = pk(), mint = pk();
  // Mainnet 12e4KVx…: version 1, active, shareholders [[CHZ4x7…, 10000]], slot 1 still holds GitHub 50898183's fee account at 5000.
  const data = config({ mint, shareholders: [[other, 10_000]], stale: [[P, 5000]] });
  const slice = data.subarray(10, shareholderOffset(1) + 34).toString("base64");
  assert.equal(readShare(slice, 1), null, `vec length is 1, so slot 1 is not a shareholder; readShare returned ${JSON.stringify(readShare(slice, 1))}`);
});

test("P1: the lookup does not list a coin whose split no longer pays this GitHub user, and Push does not pay strangers in their name", async () => {
  const P = ghAcct(50898183), other = pk(), mint = pk(), wallet = pk();
  stub({ ghId: 50898183, configs: [{ mint, data: config({ mint, shareholders: [[other, 10_000]], stale: [[P, 5000]] }), fee: fee(250_000_000) }] });
  const look = await route({ github: "p1-user" });
  assert.equal(look.error, undefined, look.error);
  const listed = look.coins.find((c) => c.mint === mint);
  const b = await route({ github: "p1-user", build: true, wallet, mint });
  const paid = b.transaction ? Transaction.from(Buffer.from(b.transaction, "base64")).instructions.at(-1).keys.slice(-1).map((k) => k.pubkey.toBase58()) : [];
  assert.ok(!listed, `listed as paying ${listed?.bps / 100}% of fees to the GitHub user; the only shareholder is ${other.slice(0, 6)}… (100%). Push built: ${!!b.transaction}, it pays ${paid.map((a) => a.slice(0, 6) + "…")}, the page then says "Fees pushed to p1-user's account."`);
});

test("P2: a push on a token-quoted coin tells the user what it costs (ATA rent for every shareholder lands on the pusher)", async () => {
  // distribute_creator_fees_v2 with shouldInitializeAta = true (hard-coded in the SDK's build) creates each missing
  // shareholder quote ATA at the payer's cost. Mainnet 2026-12-15: rent for a 165-byte account is 754,475 lamports, and
  // 12 simulated SDK pushes on USDC coins charged the payer 5,000 + 754,475 per missing shareholder ATA (2 missing: 1,513,950).
  const P = ghAcct(7001), mint = pk(), wallet = pk(), cost = 5000 + 3 * 754_475;
  stub({ ghId: 7001, simCost: cost, configs: [{ mint, quote: USDC, data: config({ mint, shareholders: [[P, 4000], [pk(), 3000], [pk(), 3000]] }), fee: fee(10_000_000) }] });
  const b = await route({ github: "p2-user", build: true, wallet, mint });
  assert.ok(b.transaction, b.error);
  const ix = Transaction.from(Buffer.from(b.transaction, "base64")).instructions.at(-1);
  assert.ok(ix.keys.some((k) => k.pubkey.toBase58() === wallet && k.isSigner && k.isWritable), "the pusher is the V2 payer (signer, writable)");
  assert.equal(ix.data[8], 1, "shouldInitializeAta is on");
  assert.equal(b.costLamports, String(cost), `the simulation says the wallet spends ${cost} lamports (${cost / 1e9} SOL); the reply carries ${JSON.stringify(b.costLamports)} and the page says "a fraction of a cent"`);
});

test("P3: a token-quoted coin's pending and Push gate are not taken from the SOL-only fee view", async () => {
  // SDK docs (getMinimumDistributableFee): for a non-SOL quote the figures "still describe SOL fees, not the
  // quote-token fees"; feesQuoteMint says SOL.
  const P = ghAcct(7002), mint = pk();
  stub({ ghId: 7002, configs: [{ mint, quote: USDC, data: config({ mint, shareholders: [[P, 10_000]] }), fee: fee(700_000_000) }] });
  const look = await route({ github: "p3-user" });
  const c = look.coins.find((x) => x.mint === mint);
  assert.ok(!(c.quote === USDC && c.pending === "700000000"), `a USDC coin is shown with pending ${c.pending} and ready ${c.ready}: that is the lamport vault (feesQuoteMint SOL), not its USDC fees`);
  const one = await route({ github: "p3-user", mint });
  assert.equal(one.quote, USDC, one.error);
  assert.equal(one.pending, null, "a token-paired coin's pending is not taken from the SOL view");
});

test("P4: a coin past the first 30 found is not refused as 'doesn't send fees to this GitHub account'", async () => {
  const P = ghAcct(7003), wallet = pk();
  const configs = Array.from({ length: 31 }, () => { const mint = pk(); return { mint, data: config({ mint, shareholders: [[P, 10_000]] }), fee: fee(50_000_000) }; });
  stub({ ghId: 7003, configs });
  const b = await route({ github: "p4-user", build: true, wallet, mint: configs[30].mint });
  assert.ok(!/doesn't send fees to this GitHub account/.test(b.error || ""), `coin #31 pays the user 100%; the push refused it with "${b.error}"`);
});

test("P5: a token anyone dropped into the fee account is not shown as waiting under a borrowed ticker", async () => {
  // Anyone can open an ATA owned by the fee PDA for any mint and send tokens there; Jupiter's symbol is the mint creator's text.
  const P = ghAcct(7004), fake = pk(), mint = pk();
  stub({ ghId: 7004, configs: [{ mint, data: config({ mint, shareholders: [[P, 10_000]] }), fee: fee(0, false) }],
    tokens: [{ pubkey: pk(), account: { data: { parsed: { info: { mint: fake, owner: P, tokenAmount: { amount: "5000000000000", decimals: 6 } } } } } }],
    meta: [{ id: fake, symbol: "USDC", name: "USD Coin" }] });
  const look = await route({ github: "p5-user" });
  const t = (look.tokens || []).find((x) => x.mint === fake);
  assert.ok(!t, `"Waiting in their fee account" lists ${t && `${t.symbol} ${Number(t.amount) / 10 ** t.decimals}`} from mint ${fake.slice(0, 6)}…, which no coin pays and pump.fun may not let them claim`);
});

test("check: the sliced read matches the SDK decoder for every real shareholder slot (10 slots, mixed bps)", async () => {
  for (let n = 1; n <= 10; n++) {
    const mint = pk(), sh = Array.from({ length: n }, (_, i) => [pk(), i + 1]);
    const d = config({ mint, shareholders: sh }), dec = PUMP_SDK.decodeSharingConfig({ data: d });
    for (let i = 0; i < n; i++) {
      const got = readShare(d.subarray(10, shareholderOffset(i) + 34).toString("base64"), i);
      assert.equal(got.mint, dec.mint.toBase58());
      assert.equal(got.bps, dec.shareholders[i].shareBps);
      assert.equal(d.subarray(shareholderOffset(i), shareholderOffset(i) + 32).equals(dec.shareholders[i].address.toBuffer()), true);
    }
  }
});

test("check: a real shareholder's push is built with only the wallet signing and pays the GitHub fee account", async () => {
  const P = ghAcct(7005), mint = pk(), wallet = pk();
  stub({ ghId: 7005, configs: [{ mint, data: config({ mint, shareholders: [[pk(), 5000], [P, 5000]] }), fee: fee(90_000_000) }] });
  const b = await route({ github: "p6-user", build: true, wallet, mint });
  assert.ok(b.transaction, b.error);
  const tx = Transaction.from(Buffer.from(b.transaction, "base64"));
  assert.deepEqual(tx.compileMessage().accountKeys.slice(0, tx.compileMessage().header.numRequiredSignatures).map((k) => k.toBase58()), [wallet]);
  assert.ok(tx.instructions.at(-1).keys.some((k) => k.pubkey.toBase58() === P && k.isWritable));
});
