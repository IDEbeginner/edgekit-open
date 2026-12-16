// Data routes (/api/data/*), all read-only GETs: holder snapshot (+ CSV), transaction decoder, priority fee
// estimate, dev history. Reads go through rpcCall (Helius), so the RPC URL never leaves the server.
import { PublicKey, SystemProgram, ComputeBudgetProgram, AddressLookupTableProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { bondingCurvePda, canonicalPumpPoolPda, PUMP_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, PUMP_FEE_PROGRAM_ID } from "@pump-fun/pump-sdk";
import { HttpError, addr } from "./http.js";
import { rpcCall } from "./rpc.js";
import * as F from "./feeds.js";
import { diagnose, summarize } from "./whyfail.js";

export const MAX_ACCOUNTS = 20_000;
export const LABELLED = 1000;
const PAGE = 1000;
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

// Program names for the decoder. IDs come from the SDKs; JUP6 is the same value src/swap.js checks orders against.
export const PROGRAMS = {
  [SystemProgram.programId.toBase58()]: "System",
  [ComputeBudgetProgram.programId.toBase58()]: "Compute budget",
  [AddressLookupTableProgram.programId.toBase58()]: "Address lookup table",
  [TOKEN_PROGRAM_ID.toBase58()]: "Token",
  [TOKEN_2022_PROGRAM_ID.toBase58()]: "Token-2022",
  [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()]: "Associated token account",
  [PUMP_PROGRAM_ID.toBase58()]: "pump.fun",
  [PUMP_AMM_PROGRAM_ID.toBase58()]: "PumpSwap",
  [PUMP_FEE_PROGRAM_ID.toBase58()]: "pump.fun fees",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter",
  // Pools and launchpads (IDs from the Raydium and Meteora SDKs; LBUZ seen in mainnet DLMM logs).
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: "Raydium CPMM",
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: "Raydium LaunchLab",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "Meteora DAMM v2",
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: "Meteora DBC",
};
// Priority fee targets the UI offers (?for=). "all" asks without accounts.
const FEE_FOR = { all: null, pump: PUMP_PROGRAM_ID.toBase58(), pumpswap: PUMP_AMM_PROGRAM_ID.toBase58(), jupiter: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" };
export const FEE_CU = 200_000;

// Short-lived cache for read-only answers (no-op where the Cache API is missing, e.g. node tests).
async function cached(key, seconds, make) {
  const c = globalThis.caches?.default;
  if (!c) return make();
  const k = new Request(`https://data.basket.cache/${key}`);
  const hit = await c.match(k).catch(() => null);
  if (hit) return hit.json();
  const v = await make();
  await c.put(k, new Response(JSON.stringify(v), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${seconds}` } })).catch(() => {});
  return v;
}

// ---------- holders ----------
// DAS token accounts → one row per owner, biggest first. amount/supply are raw integer strings.
// Owners off the ed25519 curve are PDAs (pools, lockers, vaults); the check is slow, so only the top LABELLED get it.
export function mergeHolders(accounts, supply, labels = {}) {
  const by = new Map();
  for (const a of accounts) {
    if (!a?.owner) continue;
    // shortcut: DAS sends amount as a JSON number, exact only below 2^53 (fine for pump.fun's 1e15 supply); a coin past that loses low digits.
    let raw; try { raw = BigInt(typeof a.amount === "number" ? Math.trunc(a.amount) : a.amount); } catch { continue; }
    if (raw <= 0n) continue;
    by.set(a.owner, (by.get(a.owner) || 0n) + raw);
  }
  const s = BigInt(supply || 0);
  return [...by].sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0)).map(([owner, raw], i) => ({
    owner, amount: raw.toString(),
    pct: s > 0n ? Number((raw * 1_000_000n) / s) / 10_000 : null, // 4 dp, rounded down
    label: labels[owner] || (i < LABELLED && isPda(owner) ? "Program account" : null),
  }));
}
const isPda = (a) => { try { return !PublicKey.isOnCurve(new PublicKey(a).toBytes()); } catch { return false; } };

export function rawText(raw, decimals) {
  const s = BigInt(raw).toString().padStart(decimals + 1, "0");
  if (!decimals) return s;
  const w = s.slice(0, -decimals), f = s.slice(-decimals).replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}
export function holdersCsv(snap) {
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return ["owner,amount,percent,label", ...snap.holders.map((h) => [h.owner, rawText(h.amount, snap.decimals), h.pct ?? "", q(h.label || "")].join(","))].join("\n") + "\n";
}

async function snapshot(env, mint) {
  return cached(`holders/${mint}`, 60, async () => {
    const sup = await rpcCall(env, "getTokenSupply", [mint, { commitment: "confirmed" }]).catch((e) => {
      if (e.status === 400) throw new HttpError(400, "That isn't a coin address. Paste a coin's address, not a wallet.");
      throw e;
    });
    const supply = sup?.value?.amount, decimals = sup?.value?.decimals;
    if (supply == null || decimals == null) throw new HttpError(400, "That isn't a coin address. Paste a coin's address, not a wallet.");
    const page = (p) => rpcCall(env, "getTokenAccounts", { mint, page: p, limit: PAGE, options: { showZeroBalance: false } });
    const first = await page(1);
    const accounts = [...(first?.token_accounts || [])];
    let more = accounts.length === PAGE;
    // Pages in fives until one comes back short, up to MAX_ACCOUNTS.
    for (let p = 2; more && p <= MAX_ACCOUNTS / PAGE; p += 5) {
      const ps = Array.from({ length: Math.min(5, MAX_ACCOUNTS / PAGE - p + 1) }, (_, i) => page(p + i));
      for (const r of await Promise.all(ps)) { const l = r?.token_accounts || []; accounts.push(...l); if (l.length < PAGE) more = false; }
    }
    const m = new PublicKey(mint);
    const labels = { [bondingCurvePda(m).toBase58()]: "pump.fun bonding curve", [canonicalPumpPoolPda(m).toBase58()]: "PumpSwap pool" };
    const holders = mergeHolders(accounts, supply, labels);
    return { mint, decimals, supply, accounts: accounts.length, capped: more || accounts.length >= MAX_ACCOUNTS, holders, at: new Date().toISOString() };
  });
}

// ---------- transaction decoder ----------
// getTransaction (jsonParsed) → status, fee, signer, per-account SOL and token changes, programs called.
export function decodeTx(tx, signature) {
  const msg = tx?.transaction?.message, meta = tx?.meta;
  if (!msg || !meta) throw new HttpError(404, "Couldn't find that transaction.");
  const keys = msg.accountKeys.map((k) => (typeof k === "string" ? { pubkey: k } : k));
  const sol = keys.map((k, i) => ({ account: k.pubkey, change: (BigInt(meta.postBalances?.[i] ?? 0) - BigInt(meta.preBalances?.[i] ?? 0)).toString() })).filter((x) => x.change !== "0");
  const tok = new Map();
  const add = (b, sign) => {
    const owner = b.owner || keys[b.accountIndex]?.pubkey, k = `${owner}|${b.mint}`;
    const t = tok.get(k) || { owner, mint: b.mint, decimals: b.uiTokenAmount?.decimals ?? 0, change: 0n };
    t.change += sign * BigInt(b.uiTokenAmount?.amount || "0"); tok.set(k, t);
  };
  (meta.preTokenBalances || []).forEach((b) => add(b, -1n));
  (meta.postTokenBalances || []).forEach((b) => add(b, 1n));
  const tokens = [...tok.values()].filter((t) => t.change !== 0n).map((t) => ({ ...t, change: t.change.toString() }));
  const seen = new Map();
  const note = (ix) => { const id = ix?.programId; if (id && !seen.has(id)) seen.set(id, PROGRAMS[id] || null); };
  msg.instructions.forEach(note);
  (meta.innerInstructions || []).forEach((g) => g.instructions.forEach(note));
  return {
    signature, ok: meta.err == null, err: meta.err == null ? null : JSON.stringify(meta.err).slice(0, 300),
    slot: tx.slot ?? null, time: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
    fee: String(meta.fee ?? 0), signer: (keys.find((k) => k.signer) || keys[0])?.pubkey || null,
    sol, tokens, programs: [...seen].map(([id, name]) => ({ id, name })),
    why: meta.err == null ? null : diagnose(tx, PROGRAMS),
  };
}

async function decode(env, sig) {
  return cached(`tx/${sig}`, 300, async () => {
    const tx = await rpcCall(env, "getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
    if (!tx) throw new HttpError(404, "Couldn't find that transaction. Check the signature; a brand new one can take a few seconds to show.");
    const d = decodeTx(tx, sig);
    const mints = [...new Set(d.tokens.map((t) => t.mint))];
    const meta = mints.length ? await F.tokens(env, mints.join(",")).catch(() => []) : [];
    for (const t of d.tokens) { const c = meta.find((m) => m.mint === t.mint); t.symbol = c?.symbol || null; t.name = c?.name || null; }
    return d;
  });
}

// ---------- why did it fail ----------
// One signature: the reason and fix. Not on chain at all means it never landed (it costs nothing; usually it expired).
async function whySig(env, sig) {
  return cached(`why/${sig}`, 300, async () => {
    const tx = await rpcCall(env, "getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
    if (!tx) return { signature: sig, landed: false, title: "This transaction never landed", fix: "It isn't on chain, so it cost nothing. Usually it expired before a validator took it: the network was busy or the priority fee was low. Send it again with a higher priority fee." };
    const keys = (tx.transaction?.message?.accountKeys || []);
    return { signature: sig, landed: true, time: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, fee: String(tx.meta?.fee ?? 0), signer: keys[0] || null, ...diagnose(tx, PROGRAMS) };
  });
}
// A wallet's last 100 transactions: how many failed, why, and what the failures cost in fees (up to 25 read).
async function whyWallet(env, wallet) {
  return cached(`whyw/${wallet}`, 60, async () => {
    const sigs = (await rpcCall(env, "getSignaturesForAddress", [wallet, { limit: 100, commitment: "confirmed" }])) || [];
    const failed = sigs.filter((x) => x.err != null).slice(0, 25), txs = [];
    for (let i = 0; i < failed.length; i += 5) txs.push(...(await Promise.all(failed.slice(i, i + 5).map((x) =>
      rpcCall(env, "getTransaction", [x.signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]).then((tx) => tx && { signature: x.signature, tx }).catch(() => null)))));
    return summarize(wallet, sigs, txs, PROGRAMS);
  });
}

// ---------- priority fees ----------
// micro-lamports per CU → lamports for `cu` compute units, rounded up the way the runtime charges.
export const feeLamports = (micro, cu = FEE_CU) => ((BigInt(Math.ceil(Number(micro) || 0)) * BigInt(cu) + 999_999n) / 1_000_000n).toString();
export function feeLevels(r) {
  const l = r?.priorityFeeLevels;
  if (!l) throw new HttpError(502, "Couldn't read fee levels right now. Try again in a moment.");
  return ["low", "medium", "high", "veryHigh"].map((k) => ({ level: k, microLamports: Math.ceil(Number(l[k]) || 0), lamports: feeLamports(l[k]) }));
}
async function fees(env, target) {
  if (!Object.hasOwn(FEE_FOR, target)) throw new HttpError(400, "Pick all, pump, pumpswap or jupiter.");
  return cached(`fees/${target}`, 10, async () => {
    const acc = FEE_FOR[target];
    const r = await rpcCall(env, "getPriorityFeeEstimate", [{ ...(acc ? { accountKeys: [acc] } : {}), options: { includeAllPriorityFeeLevels: true, lookbackSlots: 150 } }]);
    return { for: target, cu: FEE_CU, levels: feeLevels(r), at: new Date().toISOString() };
  });
}

// ---------- dev history ----------
const PF = "https://frontend-api-v3.pump.fun";
async function devCoins(env, q) {
  return cached(`dev/${q}`, 60, async () => {
    // A mint → its creator; anything else is taken as the creator's wallet.
    const info = await rpcCall(env, "getAccountInfo", [q, { encoding: "jsonParsed", commitment: "confirmed" }]);
    const isMint = info?.value?.data?.parsed?.type === "mint";
    let creator = q;
    if (isMint) {
      const c = await F.coin(env, q).catch(() => null);
      if (!c?.dev) throw new HttpError(404, "Couldn't find who made that coin. Paste the creator's wallet instead.");
      creator = c.dev;
    }
    // Found by testing 2026-12-03: coins-v2/user-created-coins answers; coins/user-created-coins is 404.
    try {
      const res = await fetch(`${PF}/coins-v2/user-created-coins/${creator}?offset=0&limit=50&includeNsfw=true`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`pump ${res.status}`);
      const b = await res.json();
      return { query: q, from: isMint ? "mint" : "wallet", creator, source: "pump", count: b.count ?? b.coins?.length ?? 0, coins: (b.coins || []).map(F.fromPump) };
    } catch (e) {
      console.error(`dev history pump.fun: ${e?.message}`);
    }
    // Fallback: assets the chain lists with this creator (pump.fun coins often have none; names only, no mcap).
    const r = await rpcCall(env, "getAssetsByCreator", { creatorAddress: creator, onlyVerified: false, page: 1, limit: 50 });
    const coins = (r?.items || []).filter((a) => a.interface === "FungibleToken" || a.token_info).map((a) => ({
      mint: a.id, name: a.content?.metadata?.name || null, symbol: a.content?.metadata?.symbol || null,
      icon: a.content?.links?.image || null, mcap: null, graduated: null, created: null,
    }));
    return { query: q, from: isMint ? "mint" : "wallet", creator, source: "chain", count: r?.total ?? coins.length, coins };
  });
}

// ---------- routes ----------
export async function data(req, env, url, { limited, json }) {
  if (req.method !== "GET") throw new HttpError(405, "Use GET.");
  const sp = url.searchParams;
  switch (url.pathname) {
    case "/api/data/holders": {
      const mint = addr(sp.get("mint") || "", "token address");
      await limited(env, req, "data-holders");
      return json(await snapshot(env, mint));
    }
    case "/api/data/holders.csv": {
      const mint = addr(sp.get("mint") || "", "token address");
      await limited(env, req, "data-holders");
      return new Response(holdersCsv(await snapshot(env, mint)), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="holders-${mint}.csv"`, "cache-control": "no-store" } });
    }
    case "/api/data/tx": {
      const sig = String(sp.get("sig") || "").trim();
      if (!SIG.test(sig)) throw new HttpError(400, "That isn't a valid transaction signature.");
      await limited(env, req, "data-tx");
      return json(await decode(env, sig));
    }
    case "/api/data/why": {
      await limited(env, req, "data-tx");
      const sig = String(sp.get("sig") || "").trim();
      if (sig) { if (!SIG.test(sig)) throw new HttpError(400, "That isn't a valid transaction signature."); return json(await whySig(env, sig)); }
      return json(await whyWallet(env, addr(String(sp.get("wallet") || "").trim(), "wallet")));
    }
    case "/api/data/fees": {
      await limited(env, req, "data-fees");
      return json(await fees(env, sp.get("for") || "all"));
    }
    case "/api/data/dev": {
      const q = addr(String(sp.get("q") || "").trim(), "wallet or coin address");
      await limited(env, req, "data-dev");
      return json(await devCoins(env, q));
    }
  }
  throw new HttpError(404, "Not found.");
}
