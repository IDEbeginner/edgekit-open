// Launch: coin images + metadata in R2, unsigned create (+ dev buy) and fee-split transactions built with
// @pump-fun/pump-sdk, and creator-fee claims. Non-custodial: the wallet pays and signs; the mint key is made
// and used in the browser, we only ever see its public key.
import { Connection, PublicKey, Transaction, VersionedTransaction, ComputeBudgetProgram, SystemProgram } from "@solana/web3.js";
import { NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, unpackMint, getExtensionData, ExtensionType, getScaledUiAmountConfig } from "@solana/spl-token";
import BN from "bn.js";
import { PUMP_SDK, OnlinePumpSdk, getBuyTokenAmountFromSolAmount, bondingCurvePda, feeSharingConfigPda, newBondingCurve, PUMP_PROGRAM_ID, PUMP_FEE_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, QUOTE_CONTROL_PDA, socialFeePda, Platform } from "@pump-fun/pump-sdk";
import { HttpError, addr } from "./http.js";
import { rpcCall, rpcUrl, SOL_MINT } from "./rpc.js";

const MAX_IMAGE = 2 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{16}$/;
const MAX_DEV_BUY = 50_000_000_000n; // 50 SOL: our own cap, not pump's
const U64_MAX = 18_446_744_073_709_551_615n;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // the SDK's STABLE_QUOTE_MINTS entry
// Every program a tx we build may call at the top level (IDs from the SDK and spl-token/web3.js exports).
const PROGRAMS = new Set([PUMP_PROGRAM_ID, PUMP_FEE_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ComputeBudgetProgram.programId, SystemProgram.programId].map((k) => k.toBase58()));
// Token-quoted creates and buy_v2 run over the 200k default (SDK docs: ~200-240k create, ~200-300k buy_v2).
const TOKEN_CU = 400_000;
// shortcut: flat SOL margin for the dev-buy tx's account rent and fees (it can't be simulated before the create lands); upgrade to an exact rent sum if users hit it.
const BUY_TX_SOL_MARGIN = 10_000_000n;
const enc = new TextEncoder();

// ---------- pure validation (tested in test/launch.test.js) ----------
export function imageType(bytes) {
  const b = bytes, s = (i, t) => [...t].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length >= 8 && b[0] === 0x89 && s(1, "PNG\r\n\x1a\n")) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && (s(0, "GIF87a") || s(0, "GIF89a"))) return "image/gif";
  if (b.length >= 12 && s(0, "RIFF") && s(8, "WEBP")) return "image/webp";
  return null;
}

function text(v, what, max, { required = true, oneWord = false } = {}) {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t) { if (required) throw new HttpError(400, `Add a ${what}.`); return ""; }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(t)) throw new HttpError(400, `The ${what} has characters we can't use.`);
  if (oneWord && /\s/.test(t)) throw new HttpError(400, `The ${what} can't have spaces.`);
  if (t.length > max || enc.encode(t).length > max) throw new HttpError(400, `The ${what} can be at most ${max} characters.`);
  return t;
}
function link(v, what) {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t) return "";
  let u; try { u = new URL(t); } catch { throw new HttpError(400, `The ${what} link isn't a valid web address.`); }
  if (u.protocol !== "https:" || u.username || u.password || t.length > 200) throw new HttpError(400, `The ${what} link must start with https:// (max 200 characters).`);
  return u.href;
}
export const mediaId = (url, origin) => { const m = typeof url === "string" && url.startsWith(origin + "/m/") ? url.slice(origin.length + 3) : ""; return ID.test(m) ? m : null; };

export function validateMeta(b, origin) {
  const name = text(b?.name, "name", 32), symbol = text(b?.symbol, "ticker", 10, { oneWord: true });
  const description = text(b?.description, "description", 500, { required: false });
  if (!mediaId(b?.image, origin)) throw new HttpError(400, "Upload the coin image first.");
  const out = { name, symbol, description, image: b.image, showName: true, createdOn: origin };
  for (const k of ["twitter", "telegram", "website"]) { const l = link(b?.[k], k === "twitter" ? "X" : k); if (l) out[k] = l; }
  return out;
}

export function parseLamports(v) {
  if (typeof v !== "string" || !/^\d{1,20}$/.test(v)) throw new HttpError(400, "The dev buy must be a whole number of lamports.");
  const n = BigInt(v);
  if (n > MAX_DEV_BUY) throw new HttpError(400, "The dev buy can be at most 50 SOL here.");
  return n;
}

// A raw amount of the pair token (its smallest unit, decimals read from the mint).
export function parseRaw(v) {
  if (typeof v !== "string" || !/^\d{1,20}$/.test(v)) throw new HttpError(400, "The dev buy must be a whole number of the pair token's smallest unit.");
  const n = BigInt(v);
  if (n > U64_MAX) throw new HttpError(400, "That dev buy is too large.");
  return n;
}
// Raw units -> "12.345" (never rounds; trailing zeros dropped). Only for messages.
export function unitsText(raw, decimals) {
  const s = BigInt(raw).toString().padStart(decimals + 1, "0"), w = s.slice(0, s.length - decimals), f = s.slice(s.length - decimals).replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}

// Plain words for each refusal the SDK throws while resolving a pair token (names from the SDK's error classes).
const QUOTE_REFUSALS = {
  UnsupportedQuoteMintError: "pump.fun doesn't accept this token as a pair. Pick one from the list, or a pump.fun coin.",
  QuoteBondingCurveNotEligibleError: "This pump.fun coin can't be a pair: it's in mayhem mode, or the token it trades against isn't accepted.",
  QuoteCurveAwaitingMigrationError: "This coin has finished its curve and is moving to PumpSwap. Try again once it has moved.",
  QuotePoolNotFoundError: "This coin graduated but its PumpSwap pool can't be found, so it can't be a pair.",
  QuoteReservesOutOfRangeError: "This coin's price is out of the range pump.fun can start a curve at, so it can't be a pair.",
  CurveDepthExceededError: "This coin already sits at the end of the longest pair chain pump.fun allows, so it can't be a pair.",
};
export function quoteRefusal(e) {
  if (QUOTE_REFUSALS[e?.name]) return QUOTE_REFUSALS[e.name];
  const m = String(e?.message || "");
  if (/Quote mint account not found/.test(m)) return "There's no token at that address.";
  if (/not by SPL Token or Token-2022/.test(m)) return "That address isn't a token.";
  if (/Quote chain of|InvalidQuotePool|QuoteChainAccountsRequired|zero quote reserves|\(Overflow\)/.test(m)) return "This pump.fun coin's pair chain can't be read in a usable state, so it can't be a pair right now.";
  return null;
}
// What the stock filter groups: Jupiter's "stocks" tag, or a tokenized-stock issuer's name pattern.
export const isStock = (t) => !!t && ((Array.isArray(t.tags) && t.tags.includes("stocks")) || /\bxStock\b|PreStocks|Backpack Securities|Ondo Tokenized/i.test(t.name || ""));

// A fee split: 1 to 10 recipients, each a normal wallet or a GitHub person. A GitHub entry is paid into pump.fun's
// GitHub fee account for that user id (socialFeePda(id, GitHub)), which they claim by signing in to pump.fun with GitHub.
const GH_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
export const githubLogin = (v) => String(v ?? "").trim().replace(/^@/, "").replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").replace(/\/+$/, "");
export function validateShares(list, wallet) {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length < 1 || list.length > 10) throw new HttpError(400, "A fee split needs 1 to 10 recipients.");
  const seen = new Set();
  let sum = 0;
  const out = list.map((s) => {
    if (!Number.isInteger(s?.bps) || s.bps < 1 || s.bps > 10_000) throw new HttpError(400, "Each recipient's share must be more than 0%.");
    sum += s.bps;
    if (s?.github != null) {
      const login = githubLogin(s.github);
      if (!GH_LOGIN.test(login)) throw new HttpError(400, `"${String(s.github).slice(0, 40)}" isn't a GitHub username.`);
      if (seen.has("gh:" + login.toLowerCase())) throw new HttpError(400, "Each GitHub account can appear only once in the fee split.");
      seen.add("gh:" + login.toLowerCase());
      const e = { github: login, bps: s.bps };
      // A reviewed split (the retry) carries the account the creator saw; resolveShares refuses if GitHub now says otherwise.
      if (s.githubId != null) { if (!Number.isSafeInteger(s.githubId) || s.githubId < 1) throw new HttpError(400, "That GitHub account id isn't readable. Reload and try again."); e.githubId = s.githubId; }
      if (s.address != null) e.address = addr(s.address, "fee split account");
      return e;
    }
    const a = addr(s?.address, "fee split wallet");
    if (!PublicKey.isOnCurve(new PublicKey(a).toBytes())) throw new HttpError(400, `${a.slice(0, 4)}…${a.slice(-4)} isn't a wallet address. Use normal wallets only.`);
    if (seen.has(a)) throw new HttpError(400, "Each wallet can appear only once in the fee split.");
    seen.add(a);
    return { address: a, bps: s.bps };
  });
  if (sum !== 10_000) throw new HttpError(400, `The fee split must add up to exactly 100% (it's ${sum / 100}%).`);
  if (out.length === 1 && out[0].address === wallet) throw new HttpError(400, "Creator fees already go to your wallet. Add another wallet or a GitHub account.");
  return out;
}
// GitHub username -> { id, login } for a person (pump.fun's GitHub sign-in is for people: organisations and bots can't claim).
const ghCache = new Map(); // login (lowercase) -> { v, at }, 5 min per isolate
export async function githubUser(env, login) {
  const k = login.toLowerCase(), hit = ghCache.get(k);
  if (hit && Date.now() - hit.at < 300_000) return hit.v;
  const headers = { "user-agent": "edgekit", accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) };
  const r = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (r?.status === 404) throw new HttpError(400, `There's no GitHub account called ${login}.`);
  if (!r?.ok) { const v = await githubUserFallback(login); ghCache.set(k, { v, at: Date.now() }); return v; }
  const u = await r.json();
  if (u?.type !== "User" || !Number.isSafeInteger(u?.id) || u.id < 1) throw new HttpError(400, `${login} is a GitHub ${u?.type === "Organization" ? "organisation" : "bot"}. Only a person can claim pump.fun GitHub fees: use a person's account.`);
  const v = { id: u.id, login: String(u.login) };
  ghCache.set(k, { v, at: Date.now() });
  return v;
}
// When the API refuses (unauthenticated calls from Cloudflare's shared IPs hit GitHub's limit), read the same facts from
// github.com: <login>.png redirects to avatars…/u/<id>, and /orgs/<login>/people answers 200 only for an organisation.
async function githubUserFallback(login) {
  const get = (u) => fetch(u, { redirect: "manual", headers: { "user-agent": "edgekit" }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  const [png, org] = await Promise.all([get(`https://github.com/${encodeURIComponent(login)}.png`), get(`https://github.com/orgs/${encodeURIComponent(login)}/people`)]);
  if (png?.status === 404) throw new HttpError(400, `There's no GitHub account called ${login}.`);
  const id = Number((png?.headers.get("location") || "").match(/^https:\/\/avatars\.githubusercontent\.com\/u\/(\d+)(?:\?|$)/)?.[1]);
  if (!(png?.status >= 300 && png.status < 400) || !Number.isSafeInteger(id) || id < 1 || !org || ![200, 404].includes(org.status)) throw new HttpError(502, "GitHub didn't answer, so we can't check that account. Try again in a minute.", `github fallback ${login}: ${png?.status}/${org?.status}`);
  if (org.status === 200) throw new HttpError(400, `${login} is a GitHub organisation. Only a person can claim pump.fun GitHub fees: use a person's account.`);
  return { id, login };
}
// Fills in each GitHub entry's fee account; missing = GitHub ids whose fee account doesn't exist yet (made in the split tx).
export async function resolveShares(env, shares, user = githubUser) {
  if (!shares) return { shares: null, missing: [] };
  const out = [];
  for (const s of shares) {
    if (!s.github) { out.push(s); continue; }
    const u = await user(env, s.github);
    const address = socialFeePda(String(u.id), Platform.GitHub).toBase58();
    if ((s.githubId != null && s.githubId !== u.id) || (s.address != null && s.address !== address)) throw new HttpError(409, `GitHub account @${u.login} isn't the one you reviewed (it may have been renamed). Start the split again.`);
    out.push({ address, bps: s.bps, github: u.login, githubId: u.id });
  }
  if (new Set(out.map((s) => s.address)).size !== out.length) throw new HttpError(400, "Each recipient can appear only once in the fee split.");
  const gh = out.filter((s) => s.githubId);
  if (!gh.length) return { shares: out, missing: [] };
  const accts = (await rpcCall(env, "getMultipleAccounts", [gh.map((s) => s.address), { encoding: "base64", commitment: "confirmed" }])).value;
  return { shares: out, missing: gh.filter((s, i) => accts[i]?.owner !== PUMP_FEE_PROGRAM_ID.toBase58()).map((s) => s.githubId) };
}

// Required signers of a serialized tx (legacy or v0), fee payer first.
export function signersOf(b64) {
  const m = VersionedTransaction.deserialize(Buffer.from(b64, "base64")).message;
  return m.staticAccountKeys.slice(0, m.header.numRequiredSignatures).map((k) => k.toBase58());
}
// Fails closed: fee payer must be the wallet and the signer set exactly what we expect.
export function assertSigners(b64, wallet, extra = []) {
  const s = signersOf(b64), want = [wallet, ...extra];
  if (s[0] !== wallet || s.length !== want.length || !want.every((k) => s.includes(k))) throw new HttpError(500, "We built a transaction we couldn't check. Nothing was sent.", `signers ${s.join(",")} want ${want.join(",")}`);
}
// Top-level programs a serialized tx calls.
export function programsOf(b64) {
  const m = VersionedTransaction.deserialize(Buffer.from(b64, "base64")).message;
  return [...new Set(m.compiledInstructions.map((ix) => m.staticAccountKeys[ix.programIdIndex].toBase58()))];
}
// Signers as assertSigners, plus every program on the allowlist and no lookup tables. Pump programs pass by id;
// the helper programs pass only for the instructions we build (review 4, N1). Fails closed.
const CB = ComputeBudgetProgram.programId.toBase58(), ATA_P = ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), SYS = SystemProgram.programId.toBase58();
const TOKEN_PS = new Set([TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()]);
function helperOk(program, data, keys, wallet) {
  if (program === CB) return data[0] === 2 && data.length === 5; // SetComputeUnitLimit only
  if (program === ATA_P) return data.length <= 1 && (data[0] ?? 0) <= 1 && keys[0] === wallet; // Create / CreateIdempotent, wallet pays
  if (TOKEN_PS.has(program)) return data[0] === 17 || (data[0] === 9 && keys[1] === wallet && keys[2] === wallet); // SyncNative; CloseAccount back to the wallet
  if (program === SYS) { // Transfer only, and only into the wallet's own WSOL account (the SDK's wrap step)
    if (data.length !== 12 || data.readUInt32LE(0) !== 2 || keys[0] !== wallet) return false;
    const w = new PublicKey(wallet);
    return [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some((p) => getAssociatedTokenAddressSync(NATIVE_MINT, w, true, p).toBase58() === keys[1]);
  }
  return true;
}
export function checkTx(b64, wallet, extra = []) {
  assertSigners(b64, wallet, extra);
  const m = VersionedTransaction.deserialize(Buffer.from(b64, "base64")).message, bad = programsOf(b64).filter((p) => !PROGRAMS.has(p));
  const k = m.staticAccountKeys.map((x) => x.toBase58());
  const badIx = m.compiledInstructions.findIndex((ix) => !helperOk(k[ix.programIdIndex], Buffer.from(ix.data), ix.accountKeyIndexes.map((i) => k[i]), wallet));
  if (bad.length || badIx >= 0 || m.addressTableLookups?.length) throw new HttpError(500, "We built a transaction we couldn't check. Nothing was sent.", `programs ${bad.join(",")} ix ${badIx} luts ${m.addressTableLookups?.length || 0}`);
}

// Token-2022 ScaledUiAmount: wallets show raw x multiplier / 10^decimals. Returns { scale, next } (scale 1 for
// plain mints; next = a scheduled change), or null when the multiplier can't be used (fail closed: not offered).
export function scaleOf(decoded, now = Date.now() / 1000) {
  let c = null;
  try { c = decoded?.tlvData?.length ? getScaledUiAmountConfig(decoded) : null; } catch { return null; }
  if (!c) return { scale: 1, next: null };
  const due = Number(c.newMultiplierEffectiveTimestamp) <= now, scale = due ? c.newMultiplier : c.multiplier;
  if (!(scale > 0) || !isFinite(scale)) return null;
  const next = !due && c.newMultiplier !== c.multiplier && c.newMultiplier > 0 ? { scale: c.newMultiplier, at: Number(c.newMultiplierEffectiveTimestamp) } : null;
  return { scale, next };
}
// Raw -> the raw amount at the wallet's scale (floor). Same maths as the page (public/tools/launch.js).
export const scaledRaw = (raw, scale) => (BigInt(raw) * BigInt(Math.round(scale * 1e12))) / 10n ** 12n;

// Plain words for a failed simulation.
export function simProblem(err, logs = []) {
  if (!err) return null;
  const all = JSON.stringify(err) + " " + logs.join(" ");
  if (/AccountNotFound/.test(all)) return "Your wallet has no SOL yet. Add some SOL for fees, then try again.";
  if (/insufficient lamports|InsufficientFunds/i.test(all)) return "Not enough SOL in your wallet for this. Add SOL or lower the dev buy.";
  if (/already in use/i.test(all)) return "This coin's address is already used: an earlier launch from this page may have landed, so the coin may already be live. Check your wallet's activity before launching again.";
  if (/BlockhashNotFound/.test(all)) return "The network moved on before we could check it. Try again.";
  return `Solana's test run of this failed (${JSON.stringify(err).slice(0, 120)}). Nothing was sent.`;
}

// ---------- chain helpers ----------
const sdkFor = (env) => new OnlinePumpSdk(new Connection(rpcUrl(env), "confirmed"));
let state = null; // { at, global, feeConfig, quoteControl }: pump Global + FeeConfig + QuoteControl, cached 60 s per isolate
async function pumpState(env) {
  if (state && Date.now() - state.at < 60_000) return state;
  try {
    const sdk = sdkFor(env);
    const [global, feeConfig, qc] = await Promise.all([sdk.fetchGlobal(), sdk.fetchFeeConfig(), sdk.connection.getAccountInfo(QUOTE_CONTROL_PDA)]);
    return (state = { at: Date.now(), global, feeConfig, quoteControl: qc ? PUMP_SDK.decodeQuoteControl(qc) : null });
  } catch (e) { throw new HttpError(502, "Couldn't read pump.fun's settings from Solana. Try again in a moment.", `pumpState: ${e?.message}`); }
}
// The v1 buy and buy_v2 both add 1% to the cap they're given; quote on devBuy/1.01 so the cap never exceeds
// what the user typed. q (a resolved pair token) switches the maths to that quote's curve seed and fee tier.
export function devBuyQuote(st, devBuy, q = null) {
  if (devBuy === 0n) return { quote: 0n, cap: 0n, tokens: 0n };
  const quote = (devBuy * 1000n) / 1010n;
  const cap = quote + (quote * 10n) / 1000n;
  const amount = new BN(quote.toString());
  const tokens = BigInt((q
    ? getBuyTokenAmountFromSolAmount({ global: st.global, feeConfig: st.feeConfig, mintSupply: null, bondingCurve: null, amount, quoteMint: q.mint, quoteControl: st.quoteControl, pumpQuote: q.pumpQuote?.curve, quoteTransferFee: q.transferFee })
    : getBuyTokenAmountFromSolAmount({ global: st.global, feeConfig: st.feeConfig, mintSupply: null, bondingCurve: null, amount, quoteMint: NATIVE_MINT })).toString());
  return { quote, cap, tokens };
}
// The curve seed our maths would use must be the one resolveQuoteMint read from chain; otherwise our cached settings are stale.
export function assertSeed(st, q) {
  let seed;
  try { seed = newBondingCurve(st.global, q.mint, st.quoteControl, undefined, false, q.pumpQuote?.curve).virtualQuoteReserves; } catch { seed = null; }
  if (!seed || !seed.eq(q.initial)) throw new HttpError(502, "pump.fun's pair settings changed while we checked. Try again in a moment.", `seed ${seed} vs ${q.initial}`);
}
const blockhash = async (env) => (await rpcCall(env, "getLatestBlockhash", [{ commitment: "confirmed" }])).value.blockhash;
// Serialized unsigned legacy tx, or null when it's over the 1232-byte limit.
export function trySerialize(ixs, payer, hash) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = new PublicKey(payer);
  tx.recentBlockhash = hash;
  try { return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"); }
  catch (e) { if (/too large/i.test(e?.message)) return null; throw e; }
}
function splitTx(ixs, payer, hash) {
  const b64 = trySerialize(ixs, payer, hash);
  if (b64 == null) throw new HttpError(400, "That fee split doesn't fit in one transaction. Use fewer recipients, or fewer new GitHub accounts.");
  return b64;
}
function serialize(ixs, payer, hash) {
  const b64 = trySerialize(ixs, payer, hash);
  if (b64 == null) throw new HttpError(400, "That's too much text to fit in one transaction. Shorten the name or ticker.");
  return b64;
}

// ---------- pair tokens (quotes other than SOL) ----------
const jup = (env, ids) => fetch(`https://api.jup.ag/tokens/v2/search?query=${ids.join(",")}`, { headers: { accept: "application/json", ...(env.JUP_API_KEY ? { "x-api-key": env.JUP_API_KEY } : {}) }, signal: AbortSignal.timeout(10_000) })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null);
const metaCache = new Map(); // mint -> { t, at }: Jupiter rows, 1 h per isolate (Jupiter 429s after ~3 calls a minute without a key)
// Display metadata only (symbol, name, icon, tags); amounts never come from here.
async function tokenMeta(env, ids) {
  const out = new Map(), miss = [];
  for (const id of ids) { const c = metaCache.get(id); if (c && Date.now() - c.at < 3_600_000) out.set(id, c.t); else miss.push(id); }
  for (let i = 0; i < miss.length; i += 20) {
    const got = await jup(env, miss.slice(i, i + 20));
    if (!Array.isArray(got)) break; // rate limited: the rest fall back to on-chain names
    for (const t of got) if (t?.id) { out.set(t.id, t); metaCache.set(t.id, { t, at: Date.now() }); }
  }
  return out;
}
// On-chain name + ticker when Jupiter has none: Token-2022 metadata extension, else the Metaplex metadata account.
// Both lay out [32 update authority][32 mint] (+1 key byte for Metaplex) then u32-length name and symbol.
const MPL_METADATA = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"); // copied from pump-sdk 4.3.1 MPL_TOKEN_METADATA_PROGRAM_ID; read only
export function nameSymbol(buf, at) {
  const str = () => { const n = buf.readUInt32LE(at); if (n > 200 || at + 4 + n > buf.length) throw new Error("bad metadata"); const s = buf.subarray(at + 4, at + 4 + n).toString("utf8").replace(/\0+$/, "").trim(); at += 4 + n; return s; };
  const name = str(), symbol = str();
  return symbol ? { name: name || null, symbol } : null;
}
async function chainMeta(conn, mints) { // mints: [{ key: PublicKey, info, decoded }]
  const out = new Map(), spl = [];
  for (const m of mints) {
    if (m.info.owner.equals(TOKEN_2022_PROGRAM_ID)) { try { const d = getExtensionData(ExtensionType.TokenMetadata, m.decoded.tlvData); const t = d && nameSymbol(Buffer.from(d), 64); if (t) out.set(m.key.toBase58(), t); } catch {} }
    else spl.push(m.key);
  }
  if (spl.length) {
    try {
      const pdas = spl.map((k) => PublicKey.findProgramAddressSync([Buffer.from("metadata"), MPL_METADATA.toBuffer(), k.toBuffer()], MPL_METADATA)[0]);
      const infos = [];
      for (let i = 0; i < pdas.length; i += 100) infos.push(...(await conn.getMultipleAccountsInfo(pdas.slice(i, i + 100))));
      infos.forEach((info, i) => { if (info?.owner.equals(MPL_METADATA)) { try { const t = nameSymbol(info.data, 65); if (t) out.set(spl[i].toBase58(), t); } catch {} } });
    } catch {} // names only: a failed read leaves the short address
  }
  return out;
}
const row = (mint, meta, decimals, program, source, sc = { scale: 1, next: null }) => ({ mint, symbol: meta?.symbol || `${mint.slice(0, 4)}…`, name: meta?.name || null, icon: meta?.icon || null, decimals, program, stock: isStock(meta), source, scale: sc.scale, scaleNext: sc.next });

let quotesCache = null; // { at, list }, 5 min per isolate
async function quoteList(env) {
  if (quotesCache && Date.now() - quotesCache.at < 300_000) return quotesCache.list;
  let supported, infos;
  try {
    const sdk = sdkFor(env);
    supported = await sdk.fetchSupportedQuoteMints();
    infos = [];
    for (let i = 0; i < supported.length; i += 100) infos.push(...(await sdk.connection.getMultipleAccountsInfo(supported.slice(i, i + 100).map((q) => q.mint))));
  } catch (e) { throw new HttpError(502, "Couldn't read pump.fun's pair list from Solana. Try again in a moment.", `quotes: ${e?.message}`); }
  const mints = [];
  supported.forEach((q, i) => {
    const info = infos[i];
    if (!info || !(info.owner.equals(TOKEN_PROGRAM_ID) || info.owner.equals(TOKEN_2022_PROGRAM_ID))) return; // no mint we could pay in
    try { const decoded = unpackMint(q.mint, info, info.owner), sc = scaleOf(decoded); if (sc) mints.push({ key: q.mint, info, decoded, sc, source: q.source === "sol" ? "sol" : "listed" }); } catch {}
  });
  const meta = await tokenMeta(env, mints.map((m) => m.key.toBase58()));
  const onChain = await chainMeta(sdkFor(env).connection, mints.filter((m) => !meta.has(m.key.toBase58())));
  const list = mints.map((x) => {
    const m = x.key.toBase58();
    return row(m, m === SOL_MINT ? { symbol: "SOL", name: "Solana", icon: meta.get(m)?.icon } : meta.get(m) || onChain.get(m), x.decoded.decimals, x.info.owner.toBase58(), x.source, x.sc);
  });
  const rank = (r) => (r.mint === SOL_MINT ? 0 : r.mint === USDC ? 1 : r.stock ? 3 : 2);
  list.sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
  quotesCache = { at: Date.now(), list };
  return list;
}

// Any CA -> what build needs, fresh from chain (pump-coin seeds move with price). null = SOL. Throws 400 with plain words.
async function resolveQuote(env, mint) {
  if (mint === SOL_MINT) return null;
  let key; try { key = new PublicKey(mint); } catch { throw new HttpError(400, "That isn't a valid token address."); }
  const sdk = sdkFor(env);
  let r, transferFee;
  try { r = await sdk.resolveQuoteMint(key); if (r.source !== "sol") transferFee = await sdk.fetchQuoteTransferFee(r.mint); }
  catch (e) { const why = quoteRefusal(e); if (why) throw new HttpError(400, why); throw new HttpError(502, "Couldn't check that token on Solana. Try again in a moment.", `resolve ${mint}: ${e?.message}`); }
  if (r.source === "sol") return null;
  return { mint: r.mint, source: r.source === "pumpCoin" ? "pumpCoin" : "listed", program: r.quoteTokenProgram, decimals: r.decimals, initial: r.initialVirtualQuoteReserves, pumpQuote: r.pumpQuote || null, transferFee: transferFee ?? null };
}
async function quoteBalance(env, wallet, q) {
  const ata = getAssociatedTokenAddressSync(q.mint, new PublicKey(wallet), true, q.program).toBase58();
  const v = (await rpcCall(env, "getMultipleAccounts", [[ata], { encoding: "base64", commitment: "confirmed" }])).value[0];
  if (!v || v.owner !== q.program.toBase58()) return 0n;
  const d = Buffer.from(v.data[0], "base64");
  return d.length >= 72 ? d.readBigUInt64LE(64) : 0n; // SPL token account: mint 32, owner 32, amount u64
}
// Simulates with sigVerify off; returns { problem, cost } where cost = lamports the wallet would spend.
async function simulate(env, b64, wallet) {
  const [bal, sim] = await Promise.all([
    rpcCall(env, "getBalance", [wallet, { commitment: "confirmed" }]),
    rpcCall(env, "simulateTransaction", [b64, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: [wallet] } }]),
  ]);
  const v = sim.value, post = v.accounts?.[0]?.lamports;
  return { problem: simProblem(v.err, v.logs || []), cost: !v.err && post != null ? String(BigInt(bal.value) - BigInt(post)) : null };
}

// q = { mint, program } for a coin paired with a token; null for SOL (unchanged v1 path).
async function feeShareIxs(wallet, mint, shares, q = null, missing = []) {
  const w = new PublicKey(wallet), m = new PublicKey(mint), newShareholders = shares.map((s) => ({ address: new PublicKey(s.address), shareBps: s.bps }));
  // GitHub fee accounts that don't exist yet are made first (the wallet pays their rent), as Funded does.
  const socials = await Promise.all(missing.map((id) => PUMP_SDK.createSocialFeePda({ payer: w, userId: String(id), platform: Platform.GitHub })));
  if (!q) return [...socials,
    // Harmless when empty; needed if v3 trades left creator fees on the curve (6095).
    await PUMP_SDK.sweepCreatorFeeInstruction({ payer: w, mint: m, creator: w, quoteMint: NATIVE_MINT }),
    await PUMP_SDK.createFeeSharingConfig({ creator: w, mint: m, pool: null }),
    await PUMP_SDK.updateFeeShares({ authority: w, mint: m, currentShareholders: [w], newShareholders, bondingCurveComplete: false }),
  ];
  return [...socials,
    await PUMP_SDK.sweepCreatorFeeInstruction({ payer: w, mint: m, creator: w, quoteMint: q.mint, quoteTokenProgram: q.program }),
    await PUMP_SDK.createFeeSharingConfig({ creator: w, mint: m, pool: null }),
    // updateFeeSharesV2 pays pending fees to the current shareholder's quote ATA first: make sure it exists.
    createAssociatedTokenAccountIdempotentInstruction(w, getAssociatedTokenAddressSync(q.mint, w, true, q.program), w, q.mint, q.program),
    // The v2 instruction is the SDK's path for a coin quoted in any mint (v1 is SOL only).
    await PUMP_SDK.updateFeeSharesV2({ authority: w, mint: m, currentShareholders: [w], newShareholders, quoteMint: q.mint, quoteTokenProgram: q.program, bondingCurveComplete: false }),
  ];
}

// create_v2 paired with a token, plus an optional buy_v2 dev buy paid in that token. The SDK's create+buy_v2
// is ~1460-1490 bytes for a token quote (measured 2026-12-03), so the buy goes in a second tx unless both fit.
async function buildQuoted(env, { wallet, mint, name, symbol, uri, devBuy, shares, missing, quoteMint }) {
  const q = await resolveQuote(env, quoteMint);
  if (!q) throw new HttpError(400, "That pair token can't be used.");
  const st = await pumpState(env);
  assertSeed(st, q);
  const dq = devBuyQuote(st, devBuy, q);
  if (devBuy > 0n && dq.tokens <= 0n) throw new HttpError(400, "That dev buy is too small to buy any tokens.");
  if (devBuy > 0n) {
    const have = await quoteBalance(env, wallet, q);
    if (have < dq.cap) {
      let sc = null; // amounts as the wallet shows them (ScaledUiAmount), raw if the mint can't be read
      try { const info = await sdkFor(env).connection.getAccountInfo(q.mint); sc = scaleOf(unpackMint(q.mint, info, info.owner)); } catch {}
      const ui = (r) => unitsText(sc ? scaledRaw(r, sc.scale) : r, q.decimals);
      throw new HttpError(400, `Your wallet holds ${ui(have)} of the pair token; this dev buy needs up to ${ui(dq.cap)}. Lower the dev buy or add more.`);
    }
  }
  const W = new PublicKey(wallet), M = new PublicKey(mint);
  const args = { global: st.global, mint: M, name, symbol, uri, creator: W, user: W, mayhemMode: false, quoteMint: q.mint, quoteTokenProgram: q.program, pumpQuote: q.pumpQuote?.accounts };
  let createIx, buyIxs = [];
  if (devBuy > 0n) {
    const all = await PUMP_SDK.createV2AndBuyV2Instructions({ ...args, amount: new BN(dq.tokens.toString()), quoteAmount: new BN(dq.quote.toString()) });
    if (all.length !== 3 || !all[0].programId.equals(PUMP_PROGRAM_ID)) throw new HttpError(500, "We built a transaction we couldn't check. Nothing was sent.", `createV2AndBuyV2 shape ${all.length}`);
    [createIx, ...buyIxs] = all; // [create_v2, base ATA, buy_v2]
  } else createIx = await PUMP_SDK.createV2Instruction(args);
  const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: TOKEN_CU });
  const hash = await blockhash(env);
  let createTx = trySerialize([cu(), createIx, ...buyIxs], wallet, hash), buyTx = null;
  if (createTx == null) {
    createTx = trySerialize([cu(), createIx], wallet, hash);
    if (createTx == null) throw new HttpError(400, q.source === "pumpCoin" ? "This coin sits on a long chain of pairs, which needs a lookup table to launch against. We don't build those: pick another pair." : "That's too much text to fit in one transaction. Shorten the name or ticker.");
    if (buyIxs.length) buyTx = serialize([cu(), ...buyIxs], wallet, hash);
  }
  checkTx(createTx, wallet, [mint]);
  if (buyTx) checkTx(buyTx, wallet);
  let feeShareTx = null;
  if (shares) { feeShareTx = splitTx(await feeShareIxs(wallet, mint, shares, q, missing), wallet, hash); checkTx(feeShareTx, wallet); }
  const sim = await simulate(env, createTx, wallet);
  let problem = sim.problem;
  if (!problem && buyTx && sim.cost != null) {
    const bal = BigInt((await rpcCall(env, "getBalance", [wallet, { commitment: "confirmed" }])).value);
    if (bal < BigInt(sim.cost) + BUY_TX_SOL_MARGIN) problem = `Keep at least ${unitsText(BigInt(sim.cost) + BUY_TX_SOL_MARGIN, 9)} SOL in your wallet: the launch and the dev buy's accounts and fees need it.`;
  }
  return {
    createTx, buyTx, feeShareTx, problem,
    summary: { name, symbol, uri, mint, quote: { mint: q.mint.toBase58(), decimals: q.decimals, program: q.program.toBase58(), source: q.source }, devBuyAmount: devBuy.toString(), devBuyCapAmount: dq.cap.toString(), tokens: dq.tokens.toString(), supply: st.global.tokenTotalSupply.toString(), costLamports: sim.cost, feeShares: shares },
  };
}

// The all-quotes collect, grouped by quote (each quote's instructions are contiguous, SDK docs). An instruction
// belongs to the first non-SOL quote mint among its keys; SOL legs carry none (or only WSOL).
export function claimGroups(ixs, quoteMints) {
  const quotes = new Set(quoteMints.filter((m) => m !== SOL_MINT)), groups = [];
  for (const ix of ixs) {
    const key = ix.keys.map((k) => k.pubkey.toBase58()).find((k) => quotes.has(k)) || "SOL";
    if (groups.length && groups[groups.length - 1].key === key) groups[groups.length - 1].ixs.push(ix);
    else groups.push({ key, ixs: [ix] });
  }
  return groups;
}
// Greedy: as many whole quote groups per tx as fit in 1232 bytes; a group is never split across txs.
export function packClaim(groups, wallet, hash) {
  const txs = [];
  let cur = [];
  for (const g of groups) {
    if (cur.length && trySerialize([...cur, ...g.ixs], wallet, hash) != null) { cur.push(...g.ixs); continue; }
    if (cur.length) txs.push(serialize(cur, wallet, hash));
    cur = [...g.ixs];
    if (trySerialize(cur, wallet, hash) == null) throw new HttpError(500, "Couldn't fit the claim into a transaction. Nothing was sent.", `claim group ${g.key} too large`);
  }
  if (cur.length) txs.push(serialize(cur, wallet, hash));
  return txs;
}

async function readMeta(env, origin, uri) {
  const id = mediaId(uri, origin);
  const obj = id && (await env.MEDIA.get(id));
  if (!obj || obj.httpMetadata?.contentType !== "application/json") throw new HttpError(400, "Save the coin details first (the metadata link isn't ours).");
  return obj.json();
}

// ---------- GitHub fee accounts ----------
// SharingConfig (pump fee program, 1024 bytes): 8 disc, bump @8, version @9, status @10 (0 paused, 1 active), mint @11,
// admin @43, adminRevoked @75, vec len u32 @76, then shareholders of 34 bytes (address, u16 bps) from byte 80.
// The program leaves old shareholder bytes behind when a split gets shorter, so only slots below the length count
// (money review GITHUB-PUSH P1).
const SHARING_DISC = "dBH23jPD3C6"; // base58 of the IDL discriminator [216, 74, 9, 0, 56, 140, 93, 75]
export const shareholderOffset = (i) => 80 + 34 * i;
// b64 = the account from byte 10 (the scan's dataSlice). Null when slot i is past the live list.
export function readShare(b64, i) {
  const d = Buffer.from(b64, "base64");
  if (d.length < shareholderOffset(i) + 34 - 10 || d.readUInt32LE(76 - 10) <= i) return null;
  return { mint: new PublicKey(d.subarray(1, 33)).toBase58(), bps: d.readUInt16LE(shareholderOffset(i) + 32 - 10), active: d[0] === 1, editable: d[75 - 10] === 0 };
}
// A whole SharingConfig account (base64) -> { status, mint, editable, shareholders: [{ address, bps }] }, or null.
export function readConfig(b64) {
  const d = Buffer.from(b64 || "", "base64");
  if (d.length < 80 || !d.subarray(0, 8).equals(Buffer.from([216, 74, 9, 0, 56, 140, 93, 75]))) return null;
  const n = d.readUInt32LE(76);
  if (n > 10 || d.length < shareholderOffset(n)) return null;
  return { active: d[10] === 1, mint: new PublicKey(d.subarray(11, 43)).toBase58(), editable: d[75] === 0,
    shareholders: Array.from({ length: n }, (_, i) => ({ address: new PublicKey(d.subarray(shareholderOffset(i), shareholderOffset(i) + 32)).toBase58(), bps: d.readUInt16LE(shareholderOffset(i) + 32) })) };
}
// Lookup: the fee account's SOL and the coins whose live split pays it. 10 scans; shared 60 s cache (Cache API, keyed
// by fee account) so a busy page or many visitors cost one scan a minute (review L1).
const GH_CACHE = (P) => new Request(`https://cache.edgekit.internal/gh-fees/${P}`);
async function githubFees(env, u) {
  const P = socialFeePda(String(u.id), Platform.GitHub).toBase58(), cache = globalThis.caches?.default;
  const hit = cache && (await cache.match(GH_CACHE(P)).catch(() => null));
  if (hit) return { ...(await hit.json()), github: u };
  const scan = (i) => rpcCall(env, "getProgramAccounts", [PUMP_FEE_PROGRAM_ID.toBase58(), { encoding: "base64", dataSlice: { offset: 10, length: shareholderOffset(i) + 34 - 10 }, filters: [{ memcmp: { offset: 0, bytes: SHARING_DISC } }, { memcmp: { offset: shareholderOffset(i), bytes: P } }] }])
    .then((l) => l.map((a) => readShare(a.account.data[0], i)).filter(Boolean));
  let acct, shares;
  try {
    [acct, shares] = await Promise.all([
      rpcCall(env, "getAccountInfo", [P, { encoding: "base64", commitment: "confirmed" }]).then((r) => r.value),
      Promise.all(Array.from({ length: 10 }, (_, i) => scan(i))).then((l) => l.flat()),
    ]);
  } catch (e) { throw new HttpError(502, "Couldn't read this GitHub account's fees from Solana. Try again in a moment.", `github fees: ${e?.message}`); }
  const exists = acct?.owner === PUMP_FEE_PROGRAM_ID.toBase58();
  const rent = exists ? BigInt(await rpcCall(env, "getMinimumBalanceForRentExemption", [Buffer.from(acct.data[0], "base64").length])) : 0n;
  const waiting = exists ? BigInt(acct.lamports) - rent : 0n;
  const all = [...new Map(shares.filter((x) => x.active).map((x) => [x.mint, x])).values()], list = all.slice(0, 60);
  const meta = await tokenMeta(env, list.map((c) => c.mint));
  const v = {
    account: P, exists, waitingLamports: (waiting > 0n ? waiting : 0n).toString(),
    coins: list.map((c) => ({ mint: c.mint, bps: c.bps, editable: c.editable, symbol: meta.get(c.mint)?.symbol || null, name: meta.get(c.mint)?.name || null, icon: meta.get(c.mint)?.icon || null })),
    totalCoins: all.length,
  };
  if (cache) await cache.put(GH_CACHE(P), new Response(JSON.stringify(v), { headers: { "content-type": "application/json", "cache-control": "max-age=60" } })).catch(() => {});
  return { ...v, github: u };
}
// One coin, checked against the chain (not the cached list): its live split must pay this fee account and be active.
async function githubCoin(env, P, mint) {
  const M = new PublicKey(mint);
  let cfgA, bcA;
  try { [cfgA, bcA] = (await rpcCall(env, "getMultipleAccounts", [[feeSharingConfigPda(M).toBase58(), bondingCurvePda(M).toBase58()], { encoding: "base64", commitment: "confirmed" }])).value; }
  catch (e) { throw new HttpError(502, "Couldn't read this coin from Solana. Try again in a moment.", `github coin: ${e?.message}`); }
  const cfg = cfgA?.owner === PUMP_FEE_PROGRAM_ID.toBase58() ? readConfig(cfgA.data[0]) : null;
  const share = cfg?.shareholders.find((x) => x.address === P);
  if (!cfg || cfg.mint !== mint || !share) throw new HttpError(400, "That coin doesn't send fees to this GitHub account.");
  if (!cfg.active) throw new HttpError(400, "This coin's fee split is paused, so its fees can't be pushed right now.");
  let quote = SOL_MINT;
  try { const bc = PUMP_SDK.decodeBondingCurve({ ...bcA, data: Buffer.from(bcA.data[0], "base64") }); if (bc.quoteMint && !bc.quoteMint.equals(PublicKey.default)) quote = bc.quoteMint.toBase58(); }
  catch { throw new HttpError(400, "That isn't a pump.fun coin we can read."); }
  return { mint, quote, bps: share.bps, editable: cfg.editable, recipients: cfg.shareholders.length };
}

// ---------- routes ----------
export async function launch(req, env, url, { body, limited, refuseBlocked, json }) {
  const path = url.pathname, method = req.method, origin = url.origin;
  if (!env.MEDIA && (path.startsWith("/m/") || /\/(media|metadata|build)$/.test(path))) throw new HttpError(503, "Coin uploads aren't set up here.");

  if (path.startsWith("/m/")) {
    if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Not allowed.");
    const id = path.slice(3);
    const obj = ID.test(id) && (await env.MEDIA.get(id));
    if (!obj) throw new HttpError(404, "Not found.");
    return new Response(method === "HEAD" ? null : obj.body, { headers: {
      "content-type": obj.httpMetadata?.contentType || "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'", etag: obj.httpEtag,
    } });
  }

  if (path === "/api/launch/media" && method === "POST") {
    await limited(env, req, "launch-media");
    if (Number(req.headers.get("content-length") || 0) > MAX_IMAGE + 16_384) throw new HttpError(413, "The image can be at most 2 MB.");
    if (!/multipart\/form-data/.test(req.headers.get("content-type") || "")) throw new HttpError(415, "Send the image as a file upload.");
    let file; try { file = (await req.formData()).get("file"); } catch { throw new HttpError(400, "That upload couldn't be read."); }
    if (!file || typeof file === "string") throw new HttpError(400, "Choose an image to upload.");
    if (file.size > MAX_IMAGE) throw new HttpError(413, "The image can be at most 2 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = imageType(bytes);
    if (!type) throw new HttpError(415, "Use a PNG, JPG, WebP or GIF image.");
    const id = newId();
    await env.MEDIA.put(id, bytes, { httpMetadata: { contentType: type } });
    return json({ image: `${origin}/m/${id}` });
  }

  if (path === "/api/launch/metadata" && method === "POST") {
    await limited(env, req, "launch-meta");
    const meta = validateMeta(await body(req), origin);
    const img = await env.MEDIA.head(mediaId(meta.image, origin));
    if (!img || !/^image\//.test(img.httpMetadata?.contentType || "")) throw new HttpError(400, "Upload the coin image first.");
    const id = newId();
    await env.MEDIA.put(id, JSON.stringify(meta), { httpMetadata: { contentType: "application/json" } });
    return json({ uri: `${origin}/m/${id}` });
  }

  if (path === "/api/launch/quotes" && method === "GET") {
    await limited(env, req, "launch-quote");
    return json({ quotes: await quoteList(env) }, 200, { "cache-control": "public, max-age=300" });
  }

  // Any CA: can a new coin pair with it? { ok, source, symbol, ... } or { ok: false, reason }.
  if (path === "/api/launch/quote-mint" && method === "GET") {
    await limited(env, req, "launch-quote");
    const mint = addr(url.searchParams.get("mint") || "", "token address");
    const listed = (await quoteList(env).catch(() => [])).find((r) => r.mint === mint);
    if (mint === SOL_MINT) return json({ ok: true, ...(listed || row(SOL_MINT, { symbol: "SOL", name: "Solana" }, 9, TOKEN_PROGRAM_ID.toBase58(), "sol")) });
    let q;
    try { q = await resolveQuote(env, mint); } catch (e) { if (e instanceof HttpError && e.status === 400) return json({ ok: false, reason: e.message }); throw e; }
    let meta = null, sc = null;
    if (!listed) {
      meta = (await tokenMeta(env, [mint])).get(mint);
      const conn = sdkFor(env).connection, info = await conn.getAccountInfo(q.mint).catch(() => null);
      let decoded = null; try { decoded = info && unpackMint(q.mint, info, info.owner); } catch {}
      sc = decoded && scaleOf(decoded);
      if (!sc) return json({ ok: false, reason: "Couldn't read how wallets count this token, so it can't be a pair here." });
      if (!meta) { try { meta = (await chainMeta(conn, [{ key: q.mint, info, decoded }])).get(mint); } catch {} }
    }
    const info = listed || row(mint, meta, q.decimals, q.program.toBase58(), q.source, sc);
    return json({ ok: true, ...info, decimals: q.decimals, program: q.program.toBase58(), source: q.source });
  }

  if (path === "/api/launch/quote" && method === "GET") {
    await limited(env, req, "launch-quote");
    const quoteMint = url.searchParams.get("quoteMint");
    if (quoteMint && quoteMint !== SOL_MINT) {
      const qt = await resolveQuote(env, addr(quoteMint, "pair token")), amount = parseRaw(url.searchParams.get("amount") || "");
      const st = await pumpState(env);
      assertSeed(st, qt);
      const q = devBuyQuote(st, amount, qt);
      return json({ tokens: q.tokens.toString(), capAmount: q.cap.toString(), quoteDecimals: qt.decimals, supply: st.global.tokenTotalSupply.toString(), decimals: 6 });
    }
    const lamports = parseLamports(url.searchParams.get("lamports") || "");
    const st = await pumpState(env), q = devBuyQuote(st, lamports);
    return json({ tokens: q.tokens.toString(), capLamports: q.cap.toString(), supply: st.global.tokenTotalSupply.toString(), decimals: 6 });
  }

  if (path === "/api/launch/build" && method === "POST") {
    refuseBlocked(env, req);
    await limited(env, req, "launch-build");
    const b = await body(req);
    const wallet = addr(b.wallet, "wallet"), mint = addr(b.mint, "coin address");
    if (mint === wallet || !PublicKey.isOnCurve(new PublicKey(mint).toBytes())) throw new HttpError(400, "That coin address can't be used. Reload the page.");
    const name = text(b.name, "name", 32), symbol = text(b.symbol, "ticker", 10, { oneWord: true });
    const quoteMint = b.quoteMint == null || b.quoteMint === SOL_MINT ? null : addr(b.quoteMint, "pair token");
    const devBuy = quoteMint ? parseRaw(b.devBuyAmount) : parseLamports(b.devBuyLamports);
    const { shares, missing } = await resolveShares(env, validateShares(b.feeShares, wallet));
    if (typeof b.uri !== "string") throw new HttpError(400, "Save the coin details first.");
    const meta = await readMeta(env, origin, b.uri);
    if (meta.name !== name || meta.symbol !== symbol) throw new HttpError(400, "The name or ticker changed since the details were saved. Save them again.");
    if (quoteMint) return json(await buildQuoted(env, { wallet, mint, name, symbol, uri: b.uri, devBuy, shares, missing, quoteMint }));

    const st = await pumpState(env), q = devBuyQuote(st, devBuy);
    if (devBuy > 0n && q.tokens <= 0n) throw new HttpError(400, "That dev buy is too small to buy any tokens.");
    const W = new PublicKey(wallet), M = new PublicKey(mint), args = { global: st.global, mint: M, name, symbol, uri: b.uri, creator: W, user: W, mayhemMode: false };
    // create_v2 + v1 buy: the buy_v2 variant is 1416 bytes, over the 1232-byte limit without a lookup table (spike S3).
    const ixs = devBuy > 0n
      ? await PUMP_SDK.createV2AndBuyInstructions({ ...args, amount: new BN(q.tokens.toString()), solAmount: new BN(q.quote.toString()) })
      : [await PUMP_SDK.createV2Instruction(args)];
    const hash = await blockhash(env);
    const createTx = serialize(ixs, wallet, hash);
    checkTx(createTx, wallet, [mint]);
    let feeShareTx = null;
    if (shares) { feeShareTx = splitTx(await feeShareIxs(wallet, mint, shares, null, missing), wallet, hash); checkTx(feeShareTx, wallet); }
    const sim = await simulate(env, createTx, wallet);
    return json({
      createTx, buyTx: null, feeShareTx, problem: sim.problem,
      summary: { name, symbol, uri: b.uri, mint, quote: null, devBuyLamports: devBuy.toString(), devBuyCapLamports: q.cap.toString(), tokens: q.tokens.toString(), supply: st.global.tokenTotalSupply.toString(), costLamports: sim.cost, feeShares: shares },
    });
  }

  // Simulate a tx we built after an earlier one landed (the token-paired dev buy). Signers + programs checked first.
  if (path === "/api/launch/check" && method === "POST") {
    refuseBlocked(env, req);
    await limited(env, req, "launch-build");
    const b = await body(req);
    const wallet = addr(b.wallet, "wallet");
    if (typeof b.transaction !== "string" || b.transaction.length > 2000) throw new HttpError(400, "That isn't a transaction.");
    try { checkTx(b.transaction, wallet); } catch { throw new HttpError(400, "That isn't a transaction this page made for your wallet."); }
    return json({ problem: (await simulate(env, b.transaction, wallet)).problem });
  }

  // Retry the fee split for a coin this wallet already created (the create landed, the split did not).
  if (path === "/api/launch/feeshare" && method === "POST") {
    refuseBlocked(env, req);
    await limited(env, req, "launch-build");
    const b = await body(req);
    const wallet = addr(b.wallet, "wallet"), mint = addr(b.mint, "coin address"), checked = validateShares(b.feeShares, wallet);
    if (!checked) throw new HttpError(400, "Add the fee split recipients.");
    const [bc, cfg] = (await rpcCall(env, "getMultipleAccounts", [[bondingCurvePda(new PublicKey(mint)).toBase58(), feeSharingConfigPda(new PublicKey(mint)).toBase58()], { encoding: "base64", commitment: "confirmed" }])).value;
    if (!bc) throw new HttpError(400, "That coin isn't on pump.fun yet. Wait for the launch to confirm.");
    if (cfg) throw new HttpError(400, "This coin's fee split is already set. It can't be changed.");
    const curve = PUMP_SDK.decodeBondingCurve({ ...bc, data: Buffer.from(bc.data[0], "base64") });
    if (curve.creator.toBase58() !== wallet) throw new HttpError(403, "Only the coin's creator can set its fee split.");
    if (curve.complete) throw new HttpError(400, "We can only set a split for a coin still on the curve.");
    let q = null;
    if (!curve.quoteMint.equals(PublicKey.default) && !curve.quoteMint.equals(NATIVE_MINT)) {
      try { q = { mint: curve.quoteMint, program: await sdkFor(env).fetchQuoteTokenProgram(curve.quoteMint) }; }
      catch (e) { throw new HttpError(502, "Couldn't read this coin's pair token from Solana. Try again in a moment.", `feeshare quote: ${e?.message}`); }
    }
    const { shares, missing } = await resolveShares(env, checked);
    const tx = splitTx(await feeShareIxs(wallet, mint, shares, q, missing), wallet, await blockhash(env));
    checkTx(tx, wallet);
    return json({ feeShareTx: tx, problem: (await simulate(env, tx, wallet)).problem });
  }

  if (path === "/api/launch/claim" && method === "POST") {
    await limited(env, req, "launch-claim");
    const b = await body(req);
    const wallet = addr(b.wallet, "wallet"), W = new PublicKey(wallet), sdk = sdkFor(env);
    // Pair mints the SDK can't find on its own (pump-coin pairs, de-listed pairs): the page sends the ones it launched
    // with (review 4, S1). Safe unchecked: both SDK calls only read or sweep this wallet's own creator vaults.
    if (b.quoteMints != null && (!Array.isArray(b.quoteMints) || b.quoteMints.length > 20)) throw new HttpError(400, "Send up to 20 pair tokens.");
    const extra = [...new Set((b.quoteMints || []).map((m) => addr(m, "pair token")))].filter((m) => m !== SOL_MINT).map((m) => new PublicKey(m));
    let bals, infos;
    try {
      bals = await sdk.getCreatorVaultQuoteBalances(W, extra);
      infos = await sdk.connection.getMultipleAccountsInfo(bals.filter((x) => !x.mint.equals(NATIVE_MINT) && x.total.gtn(0)).map((x) => x.mint));
    } catch (e) { throw new HttpError(502, "Couldn't read your creator fees from Solana. Try again in a moment.", `claim: ${e?.message}`); }
    const sol = bals.find((x) => x.mint.equals(NATIVE_MINT)) || { pumpVault: new BN(0), ammVault: new BN(0), total: new BN(0) };
    const owed = bals.filter((x) => !x.mint.equals(NATIVE_MINT) && x.total.gtn(0));
    const meta = owed.length ? await tokenMeta(env, owed.map((x) => x.mint.toBase58())) : new Map();
    const tokens = [];
    owed.forEach((x, i) => {
      let decoded, sc; try { decoded = unpackMint(x.mint, infos[i], x.quoteTokenProgram); sc = scaleOf(decoded); } catch { return; }
      if (!sc) return; // fail closed: amounts we can't show right are not shown or claimed
      const m = x.mint.toBase58();
      tokens.push({ ...row(m, meta.get(m), decoded.decimals, x.quoteTokenProgram.toBase58(), "listed", sc), pump: x.pumpVault.toString(), amm: x.ammVault.toString(), total: x.total.toString() });
    });
    const out = { pumpLamports: sol.pumpVault.toString(), ammLamports: sol.ammVault.toString(), totalLamports: sol.total.toString(), tokens };
    if (!b.build) return json(out);
    refuseBlocked(env, req);
    if (sol.total.lten(0) && !tokens.length) throw new HttpError(400, "There are no creator fees to claim yet.");
    let ixs;
    try { ixs = await sdk.collectCoinCreatorFeeAllQuotesInstructions(W, W, extra); }
    catch (e) { throw new HttpError(502, "Couldn't build the claim. Try again in a moment.", `collect: ${e?.message}`); }
    const want = new Set([...(sol.total.gtn(0) ? ["SOL"] : []), ...tokens.map((t) => t.mint)]);
    const txs = packClaim(claimGroups(ixs, bals.map((x) => x.mint.toBase58())).filter((g) => want.has(g.key)), wallet, await blockhash(env));
    let problem = null;
    for (const tx of txs) { checkTx(tx, wallet); problem ||= (await simulate(env, tx, wallet)).problem; }
    return json({ ...out, transactions: txs, problem });
  }

  // GitHub fees: what a GitHub person's pump.fun fee account holds, which coins pay it, one coin's pending fees, and a
  // permissionless push of a coin's fees to its recipients. The claim itself needs pump.fun's sign-in (it co-signs).
  // Modes: {github} lookup; {github, mint} one coin's pending; {github, mint, wallet, build} the push.
  if (path === "/api/launch/github" && method === "POST") {
    await limited(env, req, "launch-github");
    const b = await body(req);
    const login = githubLogin(b.github);
    if (!GH_LOGIN.test(login)) throw new HttpError(400, "Type a GitHub username, like @torvalds.");
    if (!b.mint && env.AIRL) { const { success } = await env.AIRL.limit({ key: `gh:${req.headers.get("cf-connecting-ip") || "local"}` }); if (!success) throw new HttpError(429, "Slow down a little and try again in a minute."); }
    const u = await githubUser(env, login);
    if (!b.mint) return json(await githubFees(env, u));
    const P = socialFeePda(String(u.id), Platform.GitHub).toBase58(), mint = addr(b.mint, "coin");
    const coin = await githubCoin(env, P, mint), sdk = sdkFor(env), M = new PublicKey(mint), sol = coin.quote === SOL_MINT;
    if (!b.build) {
      // SOL coins: pump.fun's own minimum check (one simulation). Token-paired coins: the push's simulation decides (review P3).
      if (!sol) return json({ ...coin, pending: null, ready: null });
      try { const f = await sdk.getMinimumDistributableFee(M); return json({ ...coin, pending: f.distributableFees.toString(), ready: !!f.canDistribute }); }
      catch (e) { throw new HttpError(502, "Couldn't read this coin's pending fees. Try again in a moment.", `min fee: ${e?.message}`); }
    }
    refuseBlocked(env, req);
    const wallet = addr(b.wallet, "wallet"), W = new PublicKey(wallet);
    if (sol) {
      const f = await sdk.getMinimumDistributableFee(M).catch(() => null);
      if (f && !f.canDistribute) throw new HttpError(400, "Not enough fees have built up on this coin to push yet. pump.fun sets a small minimum.");
    }
    let ixs;
    try { ({ instructions: ixs } = await sdk.buildDistributeCreatorFeesInstructions(M, sol ? { payer: W } : { payer: W, quoteMint: new PublicKey(coin.quote) })); }
    catch (e) { throw new HttpError(502, "Couldn't build the fee push. Try again in a moment.", `distribute: ${e?.message}`); }
    // The distribution must pay this GitHub account (review P1: never push a coin that only looked like it pays them).
    if (!ixs.at(-1)?.keys.some((k) => k.pubkey.toBase58() === P)) throw new HttpError(409, "That coin's fee split doesn't pay this GitHub account any more. Nothing was built.");
    const tx = trySerialize([ComputeBudgetProgram.setComputeUnitLimit({ units: TOKEN_CU }), ...ixs], wallet, await blockhash(env));
    if (tx == null) throw new HttpError(400, "This coin splits its fees too many ways to push in one transaction from here. Push it on pump.fun.");
    checkTx(tx, wallet);
    const sim = await simulate(env, tx, wallet);
    // costLamports: what the pusher's wallet pays (network fee, plus token-account rent on token-paired coins, review P2).
    return json({ ...coin, transaction: tx, problem: sim.problem, costLamports: sim.cost });
  }

  throw new HttpError(404, "Not found.");
}

function newId() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_");
}
