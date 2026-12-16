// Copycat check (/api/copycat?q=): every Solana coin we can find with the same ticker or name, side by side.
// Read-only. Facts for comparing, never a verdict on which one is "official".
import { HttpError, ADDR } from "./http.js";
import * as F from "./feeds.js";

const PF = "https://frontend-api-v3.pump.fun", JT = "https://api.jup.ag/tokens/v2";
export const MAX_ROWS = 40;

// Look-alike letters (Cyrillic and Greek) → Latin, then letters and digits only, lower case: "$РЕРЕ" and "Pepe" match.
const LOOK = { а: "a", в: "b", с: "c", е: "e", н: "h", і: "i", к: "k", м: "m", о: "o", р: "p", ѕ: "s", т: "t", у: "y", х: "x", α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x" };
export const key = (s) => [...String(s || "").normalize("NFKC").toLowerCase()].map((c) => LOOK[c] || c).join("").replace(/[^\p{L}\p{N}]/gu, "");

// Coins that share the ticker or the name of `target`. Most liquid first: market cap is meaningless in an empty pool.
export function same(list, target) {
  const sym = key(target.symbol), name = key(target.name), by = new Map();
  for (const c of list) {
    if (!ADDR.test(c?.mint || "")) continue; // pump.fun's search also lists coins on other chains
    const ticker = !!sym && key(c.symbol) === sym, named = !!name && key(c.name) === name;
    if (!ticker && !named && c.mint !== target.mint) continue;
    const old = by.get(c.mint) || {};
    by.set(c.mint, { ...old, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v != null)), match: ticker && named ? "both" : ticker ? "ticker" : "name" });
  }
  const at = (c) => Date.parse(c.created || "") || Infinity;
  const rows = [...by.values()].sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1) || (b.holders ?? -1) - (a.holders ?? -1));
  const best = (f) => { const l = rows.filter((c) => f(c) > 0); return l.length > 1 ? l.reduce((x, y) => (f(y) > f(x) ? y : x)).mint : null; };
  const dated = rows.filter((c) => at(c) < Infinity).sort((a, b) => at(a) - at(b));
  const i = dated.findIndex((c) => c.mint === target.mint);
  return {
    rows, oldest: dated.length > 1 ? dated[0].mint : null, liquid: best((c) => c.liquidity ?? 0), held: best((c) => c.holders ?? 0),
    place: i < 0 ? null : { n: i + 1, of: dated.length, afterFirst: at(dated[i]) - at(dated[0]) },
  };
}

const getJson = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${r.status} ${url.split("?")[0]}`);
  return r.json();
};
const slim = (c) => ({ mint: c.mint, name: c.name, symbol: c.symbol, icon: c.icon, created: c.created, mcap: c.mcap, liquidity: c.liquidity, holders: c.holders, verified: !!c.verified, match: c.match });

export async function copycat(req, env, url, { limited, json }) {
  if (req.method !== "GET") throw new HttpError(405, "Use GET.");
  const q = String(url.searchParams.get("q") || "").trim().replace(/^\$/, "").slice(0, 64);
  if (!q) throw new HttpError(400, "Enter a ticker or a coin address.");
  await limited(env, req, "search");
  const isMint = ADDR.test(q), target = isMint ? await F.coin(env, q) : { symbol: q, name: q, mint: null };
  if (!key(target.symbol) && !key(target.name)) throw new HttpError(400, "That ticker has no letters or numbers to compare.");
  const term = encodeURIComponent(target.symbol || target.name);
  const [pf, jp] = await Promise.allSettled([
    getJson(`${PF}/coins/search-v2?searchTerm=${term}&limit=50&sort=market_cap&order=DESC&includeNsfw=false`),
    getJson(`${JT}/search?query=${term}`, env.JUP_API_KEY ? { "x-api-key": env.JUP_API_KEY } : {}),
  ]);
  if (pf.status === "rejected" && jp.status === "rejected") throw new HttpError(502, "Couldn't search coins right now. Try again in a moment.");
  const list = [
    ...(pf.status === "fulfilled" && Array.isArray(pf.value) ? pf.value : []).map((c) => ({ ...F.fromPump(c), liquidity: c.canonical_pool_liquidity_usd ?? null })),
    ...(jp.status === "fulfilled" && Array.isArray(jp.value) ? jp.value : []).map(F.fromJup), // after pump.fun: its numbers win
    ...(isMint ? [target] : []),
  ];
  const r = same(list, target);
  return json({ query: q, target: isMint ? { mint: target.mint, name: target.name, symbol: target.symbol } : null, total: r.rows.length, partial: pf.status === "rejected" || jp.status === "rejected",
    oldest: r.oldest, liquid: r.liquid, held: r.held, place: r.place, rows: await F.fillIcons(env, r.rows.slice(0, MAX_ROWS).map(slim)) }, 200, { "cache-control": "public, max-age=30" });
}
