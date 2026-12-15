// Coin data. Jupiter tokens v2 for trending / traded / new (every Solana token, owner D9), pump.fun's own
// frontend API for live streams and search. Both answered from Workers in spike S1. pump.fun's API is
// unofficial: when it fails we fall back to Jupiter and say nothing is broken.
import { HttpError } from "./http.js";
import { rpcCall } from "./rpc.js";

const JT = "https://api.jup.ag/tokens/v2";
const PF = "https://frontend-api-v3.pump.fun";
const jh = (env) => ({ accept: "application/json", ...(env.JUP_API_KEY ? { "x-api-key": env.JUP_API_KEY } : {}) });

async function getJson(url, headers = { accept: "application/json" }) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${res.status} ${url.split("?")[0]}`);
  return res.json();
}

// One shape for every list in the app.
export function fromJup(t) {
  const s1 = t.stats1h || {}, s24 = t.stats24h || {};
  return {
    mint: t.id, name: t.name, symbol: t.symbol, icon: t.icon || null, decimals: t.decimals,
    mcap: t.mcap ?? t.fdv ?? null, price: t.usdPrice ?? null, liquidity: t.liquidity ?? null,
    holders: t.holderCount ?? null, change1h: s1.priceChange ?? null, change24h: s24.priceChange ?? null,
    vol1h: s1.buyVolume != null ? (s1.buyVolume || 0) + (s1.sellVolume || 0) : null,
    vol24h: s24.buyVolume != null ? (s24.buyVolume || 0) + (s24.sellVolume || 0) : null,
    graduated: t.graduatedAt ? true : t.bondingCurve != null ? t.bondingCurve >= 100 : null,
    curve: t.bondingCurve ?? null, created: t.firstPool?.createdAt || t.createdAt || null,
    organic: t.organicScoreLabel || null, verified: !!t.isVerified, dev: t.dev || null,
    mintAuthority: t.mintAuthority ?? null, freezeAuthority: t.freezeAuthority ?? null,
    topHolders: t.audit?.topHoldersPercentage ?? null, devBalance: t.audit?.devBalancePercentage ?? null,
  };
}
export function fromPump(c) {
  return {
    mint: c.mint, name: c.name, symbol: c.symbol, icon: c.image_uri || null, decimals: c.base_decimals ?? 6,
    mcap: c.usd_market_cap ?? c.market_cap_usd ?? null, price: null, liquidity: null, holders: null,
    change1h: null, change24h: null, vol1h: null, vol24h: null,
    pump: c.program !== "non_launchpad", graduated: c.program === "non_launchpad" ? null : !!c.complete, curve: null, created: c.created_timestamp ? new Date(c.created_timestamp).toISOString() : null,
    live: !!c.is_currently_live, viewers: c.num_participants ?? null, dev: c.creator || null,
    twitter: c.twitter || null, website: c.website || null, telegram: c.telegram || null, description: c.description || null,
  };
}

// Coins people trade, not plumbing: drop tokenized stocks, staked SOL, stablecoins and LP / vault tokens.
const NOT_COINS = new Set(["stocks", "rwa", "xstocks", "equities", "lst"]);
// shortcut: bridged majors from other chains are matched by symbol; switch to a mint list if a Solana coin gets caught.
const BRIDGED = /^((cb|w|z|t|x)?btc|w?eth|zec|hype|w?near|doge|pepe|xmr|xrp|sui|bnb|avax|link|ltc|ada|trx|ton|wbnb)$/i;
export const isCoin = (t) => !(t.tags || []).some((g) => NOT_COINS.has(g)) && !BRIDGED.test(t.symbol || "") && !/^(w?usd|usd[a-z0-9]*|.*usd[ct]?|eurc|pyusd|jlp|jupsol|msol|jitosol|bsol)$/i.test(t.symbol || "");

// Trending memecoins (the terminal-style table): Jupiter's trending list for one window, kept to coins born on a
// launchpad (pump.fun, letsbonk, LaunchLab, DBC...), so stocks, majors and stables drop out.
export const WINDOWS = ["5m", "1h", "6h", "24h"];
const pct = (n) => (Number.isFinite(n) ? n : null);
export function trendRow(t, w) {
  const s = t["stats" + w] || {}, a = t.audit || {};
  const buyVol = s.buyVolume ?? 0, sellVol = s.sellVolume ?? 0;
  return {
    mint: t.id, name: t.name, symbol: t.symbol, icon: t.icon || null, launchpad: t.launchpad,
    created: t.firstPool?.createdAt || t.createdAt || null, graduated: t.graduatedAt || null,
    twitter: t.twitter || null, website: t.website || null, telegram: t.telegram || null,
    mcap: t.mcap ?? t.fdv ?? null, change: pct(s.priceChange), liquidity: t.liquidity ?? null,
    vol: buyVol + sellVol, buyVol, sellVol, buys: s.numBuys ?? 0, sells: s.numSells ?? 0, traders: s.numTraders ?? null,
    holders: t.holderCount ?? null, top10: pct(a.topHoldersPercentage), dev: pct(a.devBalancePercentage),
    devMints: a.devMints ?? null, devMigrations: a.devMigrations ?? null, organic: pct(t.organicScore),
    mintOff: a.mintAuthorityDisabled ?? null, freezeOff: a.freezeAuthorityDisabled ?? null,
  };
}
export async function trending(env, w) {
  if (!WINDOWS.includes(w)) throw new HttpError(400, "Pick 5m, 1h, 6h or 24h.");
  const a = await getJson(`${JT}/toptrending/${w}?limit=100`, jh(env)).catch(() => { throw new HttpError(502, "Couldn't load trending coins. Try again in a moment."); });
  // shortcut: verified Meteora DBC tokens are project tokens (MET and the like), not memes; widen if others slip in.
  return fillIcons(env, a.filter((t) => t.launchpad && isCoin(t) && !(t.launchpad === "met-dbc" && t.isVerified)).map((t) => trendRow(t, w)).slice(0, 60));
}

// New coins: Jupiter's newest pools (only ~30) topped up with every trending window, kept if launched in the last 24 h,
// newest first. Same row shape as trending, stats from window w.
export async function newCoins(env, w) {
  if (!WINDOWS.includes(w)) throw new HttpError(400, "Pick 5m, 1h, 6h or 24h.");
  const lists = await Promise.allSettled([`recent`, ...WINDOWS.map((x) => `toptrending/${x}?limit=100`)].map((p) => getJson(`${JT}/${p}`, jh(env))));
  if (lists.every((r) => r.status !== "fulfilled")) throw new HttpError(502, "Couldn't load new coins. Try again in a moment.");
  const seen = new Set(), day = Date.now() - 86_400_000, out = [];
  for (const r of lists) for (const t of r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []) {
    if (!t?.id || seen.has(t.id) || !isCoin(t)) continue;
    seen.add(t.id);
    const made = Date.parse(t.firstPool?.createdAt || t.createdAt || "");
    if (made > day) out.push(trendRow(t, w));
  }
  out.sort((x, y) => Date.parse(y.created) - Date.parse(x.created));
  return fillIcons(env, out.slice(0, 150));
}
export async function feed(env, kind) {
  if (kind === "live") {
    const a = await getJson(`${PF}/coins/currently-live?limit=48&offset=0&includeNsfw=false`);
    return a.map(fromPump);
  }
  const path = { trending: "toptrending/1h?limit=100", traded: "toptraded/1h?limit=100", volume: "toptraded/24h?limit=100", new: "recent" }[kind];
  if (!path) throw new HttpError(404, "No such feed.");
  const a = await getJson(`${JT}/${path}`, jh(env));
  if (kind === "volume") return a.filter(isCoin).map(fromJup).filter((c) => c.vol24h > 0).sort((x, y) => y.vol24h - x.vol24h).slice(0, 48);
  return a.slice(0, 48).map(fromJup);
}

// Coins whose feed row has no image: read it from the coin's on-chain metadata (Helius DAS, one batched call). Best effort.
export async function fillIcons(env, list) {
  const need = list.filter((c) => !c.icon && c.mint).slice(0, 100);
  if (!need.length) return list;
  try {
    const got = await rpcCall(env, "getAssetBatch", { ids: need.map((c) => c.mint) });
    const byId = new Map((got || []).filter(Boolean).map((a) => [a.id, a.content?.links?.image || a.content?.files?.find((x) => /^image\//.test(x?.mime || ""))?.uri || a.content?.files?.[0]?.uri || null]));
    for (const c of need) { const u = byId.get(c.mint); if (typeof u === "string" && /^https:\/\//.test(u)) c.icon = u; }
  } catch {}
  return list;
}
export async function search(env, q) {
  q = String(q || "").trim().slice(0, 64);
  if (!q) return [];
  const [pf, jp] = await Promise.allSettled([
    getJson(`${PF}/coins/search-v2?searchTerm=${encodeURIComponent(q)}&limit=12&sort=market_cap&order=DESC&includeNsfw=false`),
    getJson(`${JT}/search?query=${encodeURIComponent(q)}`, jh(env)),
  ]);
  const jmap = new Map((jp.status === "fulfilled" ? jp.value : []).map((t) => [t.id, t]));
  const out = [], seen = new Set();
  for (const c of pf.status === "fulfilled" && Array.isArray(pf.value) ? pf.value : []) {
    const j = jmap.get(c.mint);
    out.push(j ? { ...fromPump(c), ...stripNull(fromJup(j)) } : fromPump(c)); seen.add(c.mint);
  }
  for (const t of jmap.values()) if (!seen.has(t.id)) out.push(fromJup(t));
  return fillIcons(env, out.slice(0, 16));
}
const stripNull = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

export async function coin(env, mint) {
  const [pf, jp] = await Promise.allSettled([
    getJson(`${PF}/coins/search-v2?searchTerm=${mint}&limit=1`),
    getJson(`${JT}/search?query=${mint}`, jh(env)),
  ]);
  const p = pf.status === "fulfilled" && Array.isArray(pf.value) ? pf.value.find((c) => c.mint === mint) : null;
  const j = jp.status === "fulfilled" ? jp.value.find((t) => t.id === mint) : null;
  if (!p && !j) throw new HttpError(404, "Couldn't find that coin.");
  return { ...(p ? fromPump(p) : {}), ...(j ? stripNull(fromJup(j)) : {}) };
}

export async function solPrice(env) {
  try { const r = await getJson(`${PF}/sol-price`); if (r?.solPrice) return r.solPrice; } catch {}
  const r = await getJson(`https://api.jup.ag/price/v3?ids=So11111111111111111111111111111111111111112`, jh(env));
  return r?.So11111111111111111111111111111111111111112?.usdPrice ?? null;
}

// USD prices for up to 50 mints (Jupiter price v3). Missing mints are simply absent.
export async function prices(env, ids) {
  ids = [...new Set(String(ids || "").split(",").filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)))].slice(0, 50);
  if (!ids.length) return {};
  const r = await getJson(`https://api.jup.ag/price/v3?ids=${ids.join(",")}`, jh(env));
  return Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k, { usd: v?.usdPrice ?? null, decimals: v?.decimals ?? null }]));
}
// Token metadata (name, symbol, icon, decimals) for up to 50 mints via Jupiter search.
export async function tokens(env, ids) {
  ids = [...new Set(String(ids || "").split(",").filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)))].slice(0, 50);
  if (!ids.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 20) out.push(...(await getJson(`${JT}/search?query=${ids.slice(i, i + 20).join(",")}`, jh(env)).catch(() => [])));
  return out.map(fromJup);
}
