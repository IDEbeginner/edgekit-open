// Wallet history (/api/history?address=&before=): one page of a wallet's transactions as plain rows for the CSV export.
// The Helius key comes out of SOLANA_RPC_URL as in src/wallet.js and is never returned, logged or put in an error detail.
import { HttpError, addr } from "./http.js";
import { rpcUrl, SOL_MINT } from "./rpc.js";
import { parseSwap } from "./wallet.js";

const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const RENT = 10_000_000n; // 0.01 SOL: account rent that moves along with a token transfer

// One enhanced transaction → rows. `sol` is the wallet's whole SOL change in that transaction, wrapped SOL and fee
// included, and sits on the first row only, as does `fee`: adding up the column gives the real change in SOL.
export function rows(tx, wallet) {
  if (!tx?.signature) return [];
  let sol = BigInt(Math.trunc(Number((tx.accountData || []).find((a) => a.account === wallet)?.nativeBalanceChange || 0)));
  const tok = new Map();
  for (const a of tx.accountData || []) for (const c of a.tokenBalanceChanges || []) {
    if (c.userAccount !== wallet || !/^-?\d+$/.test(String(c.rawTokenAmount?.tokenAmount))) continue;
    const v = BigInt(c.rawTokenAmount.tokenAmount);
    if (c.mint === SOL_MINT) { sol += v; continue; }
    const t = tok.get(c.mint) || { raw: 0n, decimals: c.rawTokenAmount.decimals };
    t.raw += v; tok.set(c.mint, t);
  }
  const moved = [...tok].filter(([, t]) => t.raw !== 0n), fee = tx.feePayer === wallet && Number.isSafeInteger(tx.fee) ? BigInt(tx.fee) : 0n;
  const base = { time: tx.timestamp ?? null, sig: tx.signature, sol: sol.toString(), fee: fee.toString(), mint: null, raw: null, decimals: null };
  const row = (type, m, i = 0) => ({ ...base, ...(i ? { sol: "0", fee: "0" } : {}), type, ...(m ? { mint: m[0], raw: m[1].raw.toString(), decimals: m[1].decimals } : {}) });
  if (tx.transactionError) return fee || sol ? [row("failed")] : [];
  const s = parseSwap(tx, wallet);
  if (s && moved.length === 1) return [row(s.side, moved[0])];
  const net = sol + fee, small = net <= RENT && net >= -RENT;
  if (moved.length === 1 && small) return [row(moved[0][1].raw > 0n ? "received" : "sent", moved[0])];
  if (moved.length) return moved.map((m, i) => row("other", m, i));
  if (net !== 0n) return [row(tx.type === "TRANSFER" ? (net > 0n ? "received" : "sent") : "other")];
  return fee ? [row("fee")] : [];
}

export async function history(req, env, url, { limited, json }) {
  if (req.method !== "GET") throw new HttpError(405, "Use GET.");
  const address = addr(url.searchParams.get("address") || "", "wallet address"), before = url.searchParams.get("before") || "";
  if (before && !SIG.test(before)) throw new HttpError(400, "That isn't a valid place to continue from.");
  await limited(env, req, "wallet");
  let key = null;
  try { key = new URL(rpcUrl(env)).searchParams.get("api-key"); } catch {}
  if (!key) throw new HttpError(503, "Wallet history isn't set up on this site yet.");
  let res, b;
  try { res = await fetch(`https://api.helius.xyz/v0/addresses/${address}/transactions?limit=100${before ? `&before=${before}` : ""}&api-key=${key}`, { signal: AbortSignal.timeout(20_000) }); b = await res.json().catch(() => null); }
  catch { throw new HttpError(502, "Couldn't reach the wallet history service. Try again in a moment.", "helius enhanced: network"); }
  if (!Array.isArray(b)) {
    const next = String(b?.error || "").match(/parameter set to ([1-9A-HJ-NP-Za-km-z]{64,90})/);
    if (next) return json({ rows: [], read: 0, oldest: null, next: next[1] });
    if (res.status === 429) throw new HttpError(429, "The wallet history service is busy. Try again in a minute.");
    throw new HttpError(502, "Couldn't read this wallet's history right now. Try again in a moment.", `helius enhanced: HTTP ${res.status}`);
  }
  const last = b[b.length - 1];
  return json({ rows: b.flatMap((t) => rows(t, address)), read: b.length, oldest: last?.timestamp ?? null, next: last?.signature ?? null });
}
