// Coin discovery, market data, wallet and privacy reads, proof cards.
// Left out: /api/rings/rpc (a raw RPC proxy) and /api/rings/spr (the Rings SDK's encrypted prover and indexer channel,
// meaningless without the browser SDK; use the Privacy tools in the app), /api/data/holders.csv (get_holders has the same rows).
import { mint, wallet, obj, SIG } from "./common.js";

// Drop icons and empty fields so a coin list stays small for an LLM.
const slim = ({ icon, ...c }) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null && v !== undefined));
// The same filters as the Trending and New coins pages (public/tools/discover.js).
export function filterCoins(list, a = {}) {
  if (!Array.isArray(list)) return list;
  const q = String(a.q || "").trim().replace(/^\$/, ""), ca = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q), ql = q.toLowerCase(), now = Date.now();
  let out = list.filter((c) =>
    (!q || (ca ? c.mint === q : String(c.symbol || "").toLowerCase().includes(ql) || String(c.name || "").toLowerCase().includes(ql)))
    && (!a.launchpad || String(c.launchpad || "").toLowerCase() === String(a.launchpad).toLowerCase())
    && (a.mcapMin == null || c.mcap >= a.mcapMin) && (a.mcapMax == null || c.mcap <= a.mcapMax)
    && (a.liquidityMin == null || c.liquidity >= a.liquidityMin) && (a.volMin == null || c.vol >= a.volMin)
    && (a.maxAgeSeconds == null || (c.created && (now - Date.parse(c.created)) / 1000 <= a.maxAgeSeconds)));
  if (a.sort) { const d = a.order === "asc" ? 1 : -1; out = [...out].sort((x, y) => (x[a.sort] == null) - (y[a.sort] == null) || d * ((x[a.sort] ?? 0) - (y[a.sort] ?? 0))); }
  return out.slice(0, a.limit || 30);
}
const slimList = (l) => (Array.isArray(l) ? l.map(slim) : l);

const COIN_FIELDS = "price and mcap in USD, liquidity in USD, holders, change1h and change24h in %, vol1h and vol24h in USD, graduated (left the pump.fun curve), created (ISO time)";
const uiAmount = { type: "string", pattern: "^[0-9,]*\\.?[0-9]*$", patternHint: "a plain number like 1000 or 2.5", maxLength: 40 };

export default [
  // ---------- Discover ----------
  {
    name: "search_coins", title: "Search coins", group: "Discover", kind: "read",
    description: `Find Solana coins by name, ticker or mint address, across pump.fun and Jupiter. Returns up to 16 coins (mint, name, symbol, ${COIN_FIELDS}); fields that aren't known are left out.`,
    input: obj({ q: { type: "string", minLength: 1, maxLength: 64, description: "Name, ticker or mint address to search for" } }, ["q"]),
    route: { method: "GET", path: "/api/search" },
    shape: slimList,
  },
  {
    name: "get_coin", title: "Coin details", group: "Discover", kind: "read",
    description: `Details for one coin by mint: ${COIN_FIELDS}, plus mintAuthority and freezeAuthority (null = revoked), topHolders and devBalance (% of supply), organic score, verified flag, dev wallet and socials when known. Use token_check for a full safety read.`,
    input: obj({ mint: mint("The coin's mint address") }, ["mint"]),
    route: { method: "GET", path: "/api/coin/{mint}" },
    map: () => ({}),
    shape: slim,
  },
  {
    name: "get_coin_feed", title: "Coin feed", group: "Discover", kind: "read",
    description: `A live list of up to 48 coins. trending = Jupiter's top trending in the last hour, traded = most traded in the last hour, volume = biggest 24h volume (stablecoins, stocks and bridged majors removed), new = newest coins, live = pump.fun coins streaming live right now. Each coin has mint, name, symbol and ${COIN_FIELDS} where the feed knows them.`,
    input: obj({ kind: { type: "string", enum: ["trending", "traded", "volume", "new", "live"], description: "Which list to read" } }, ["kind"]),
    route: { method: "GET", path: "/api/feed/{kind}" },
    map: () => ({}),
    shape: slimList,
  },
  ...[
    ["get_trending", "Trending memecoins", "/api/trending", "Memecoins moving right now (Jupiter's top trending, launchpad coins only: pump.fun, StonkFun, Raydium LaunchLab, Meteora, letsbonk...), in trending order. Up to 60 coins."],
    ["get_new_coins", "New coins", "/api/newcoins", "Coins launched in the last 24 hours, newest first. Up to 150 coins."],
  ].map(([name, title, path, what]) => ({
    name, title, group: "Discover", kind: "read",
    description: `${what} Each coin: mint, name, symbol, launchpad, created and graduated (ISO), mcap, change (% over the window), liquidity, vol / buyVol / sellVol (USD over the window), buys, sells, traders, holders, top10 and dev (% of supply), devMints and devMigrations (the dev's launches), organic score (0-100), mintOff and freezeOff (authority revoked), socials. Optional filters: q (ticker or name, or an exact mint), launchpad, market cap range, min liquidity, min volume, launched within N seconds; sort by mcap, liquidity or vol.`,
    input: obj({
      window: { type: "string", enum: ["5m", "1h", "6h", "24h"], description: "Window for change, volume and txns (default 1h)" },
      q: { type: "string", maxLength: 64, description: "Ticker or name to match, or an exact mint address" },
      launchpad: { type: "string", maxLength: 40, description: "Only this launchpad, e.g. pump.fun, stonkfun, raydium-launchlab, met-dbc, letsbonk.fun" },
      mcapMin: { type: "number", minimum: 0, description: "Minimum market cap, USD" },
      mcapMax: { type: "number", minimum: 0, description: "Maximum market cap, USD" },
      liquidityMin: { type: "number", minimum: 0, description: "Minimum liquidity, USD" },
      volMin: { type: "number", minimum: 0, description: "Minimum volume over the window, USD" },
      maxAgeSeconds: { type: "integer", minimum: 1, description: "Only coins launched within this many seconds" },
      sort: { type: "string", enum: ["mcap", "liquidity", "vol"], description: "Sort by this field instead of the list's own order" },
      order: { type: "string", enum: ["desc", "asc"], description: "Sort direction (default desc: highest first)" },
      limit: { type: "integer", minimum: 1, maximum: 150, description: "At most this many coins (default 30)" },
    }),
    route: { method: "GET", path },
    map: (a) => ({ query: { w: a.window || "1h" } }),
    shape: (list, a) => filterCoins(list, a).map(slim),
  })),
  {
    name: "get_prices", title: "Token prices", group: "Discover", kind: "read",
    description: "USD prices for up to 50 token mints from Jupiter. Returns an object keyed by mint: { usd, decimals }. A mint Jupiter doesn't price is missing from the reply. SOL is So11111111111111111111111111111111111111112.",
    input: obj({ ids: { type: "array", minItems: 1, maxItems: 50, items: mint(), description: "Mint addresses to price (1 to 50)" } }, ["ids"]),
    route: { method: "GET", path: "/api/prices" },
    map: (a) => ({ query: { ids: a.ids.join(",") } }),
  },
  {
    name: "get_token_metadata", title: "Token metadata", group: "Discover", kind: "read",
    description: `Names, symbols, decimals and market stats for up to 50 token mints. Returns a list of coins (mint, name, symbol, decimals, ${COIN_FIELDS}). Mints Jupiter doesn't know are missing.`,
    input: obj({ ids: { type: "array", minItems: 1, maxItems: 50, items: mint(), description: "Mint addresses (1 to 50)" } }, ["ids"]),
    route: { method: "GET", path: "/api/tokens" },
    map: (a) => ({ query: { ids: a.ids.join(",") } }),
    shape: slimList,
  },
  {
    name: "get_sol_price", title: "SOL price", group: "Discover", kind: "read",
    description: "The current SOL price in USD. Returns { usd }.",
    input: obj({}),
    route: { method: "GET", path: "/api/sol-price" },
  },

  // ---------- Data ----------
  {
    name: "get_holders", title: "Holder snapshot", group: "Data", kind: "read",
    description: "Who holds a coin: one row per owner wallet, biggest first, with amount (raw integer string, smallest unit), pct of supply and a label for known program accounts (pump.fun curve, PumpSwap pool, other PDAs). Reads up to 20,000 token accounts (capped = true when there were more). Returns the top rows only, plus decimals, supply (raw) and the total number of accounts.",
    input: obj({
      mint: mint("The coin's mint address"),
      top: { type: "integer", minimum: 1, maximum: 200, default: 25, description: "How many top holders to return (default 25)" },
    }, ["mint"]),
    route: { method: "GET", path: "/api/data/holders" },
    map: (a) => ({ query: { mint: a.mint } }),
    shape: ({ holders, ...s }, a) => ({ ...s, shown: Math.min(holders.length, a.top ?? 25), owners: holders.length, holders: holders.slice(0, a.top ?? 25) }),
  },
  {
    name: "get_priority_fees", title: "Priority fees", group: "Data", kind: "read",
    description: "Current Solana priority fee estimates at four levels (low, medium, high, veryHigh), each as microLamports per compute unit and as lamports for a 200,000 compute unit transaction. Pick a target for fees specific to pump.fun, PumpSwap or Jupiter, or all for the network in general.",
    input: obj({ for: { type: "string", enum: ["all", "pump", "pumpswap", "jupiter"], default: "all", description: "Which programs to estimate for (default all)" } }),
    route: { method: "GET", path: "/api/data/fees" },
  },
  {
    name: "decode_transaction", title: "Decode a transaction", group: "Data", kind: "read",
    description: "Explain a confirmed transaction by signature: success or error, fee (lamports), signer, SOL balance changes per account (lamports), token changes per owner and mint (raw amounts, with symbol and name), and the programs it called by name.",
    input: obj({ sig: { type: "string", pattern: SIG, patternHint: "a transaction signature", description: "The transaction signature" } }, ["sig"]),
    route: { method: "GET", path: "/api/data/tx" },
  },
  {
    name: "check_larp", title: "LARP check", group: "Token", kind: "read",
    description: "Is a Solana tech project's tech real? Give a coin mint (CA), or a link to the project's GitHub repo, website or X post (to check a project before its coin). Reads what was promised (coin description, linked tweet, site pages, READMEs), audits GitHub (repo age vs launch, commits, authors, code files, tests, fork, first-commit size, commits since launch), on-chain programs named in its site or code (deployed, frozen or who can upgrade, recent use, how many different wallets use it), calls the site's own API endpoints (status, data keys, newest timestamp), checks whether the coin is the project's own (CA on site or README, creator wallet controls the program, matching X accounts) and the coin's fairness (top 10, dev share, authorities, how many coins the dev launched). Returns verdict (REAL, LIKELY REAL, PARTLY REAL, LIKELY LARP, LARP, NO TECH CLAIMED, CAN'T TELL), oneLine, claims [{claim, source, status: proven|partly|not found|contradicted, evidence}], proof {score 0-100 computed from the evidence, parts}, ownership {label, signals}, fairness {label, notes}, probes, repos, origin, programs, site, good, concerns. Takes 5-30 s. 'not found' means not visible, not proven fake.",
    input: obj({ q: { type: "string", minLength: 4, maxLength: 300, description: "A coin mint (CA), or a GitHub, website or X post link" } }, ["q"]),
    route: { method: "GET", path: "/api/larp" },
  },
  {
    name: "get_coin_lore", title: "Lore check", group: "Data", kind: "read",
    description: "The real story behind a Solana coin from its mint (CA): where the idea comes from and what its community says, retold only from the coin's own description, the tweet its X link points to (text, author, date) and its website text. Returns oneLine, story, origin (tweet, website, description or unknown), missing (what couldn't be found), the tweet, description, links, name, symbol, launched and mcap. Not a safety check: pair it with get_coin (authorities, holders, dev balance).",
    input: obj({ mint: mint("The coin's mint address (CA)") }, ["mint"]),
    route: { method: "GET", path: "/api/lore" },
  },
  {
    name: "why_did_it_fail", title: "Why did it fail?", group: "Data", kind: "read",
    description: "Explain failed transactions. With sig: the reason in plain words (kind: slippage, sol, tokens, compute, graduated, frozen, expired, busy, exists, owner, bot, other), title, fix, the program that stopped it, its error code and message, and the fee paid (lamports). landed false means it never reached the chain and cost nothing. With wallet: of its last 100 transactions, how many failed, feesLamports spent on failed tries (up to 25 read), reasons ranked by count with a fix each, and the failed rows.",
    input: obj({ sig: { type: "string", pattern: SIG, patternHint: "a transaction signature", description: "A transaction signature" }, wallet: { type: "string", description: "Or a wallet address" } }, []),
    route: { method: "GET", path: "/api/data/why" },
  },
  {
    name: "get_dev_history", title: "Dev history", group: "Data", kind: "read",
    description: "Every coin a creator has launched. Give a coin's mint to look up its creator, or the creator's wallet directly. Returns the creator wallet, the source (pump = pump.fun's list with market cap and graduation, chain = fallback with names only) and up to 50 coins.",
    input: obj({ q: wallet("A coin mint address or a creator's wallet address") }, ["q"]),
    route: { method: "GET", path: "/api/data/dev" },
    shape: (d) => ({ ...d, coins: slimList(d.coins) }),
  },
  {
    name: "get_staking_yields", title: "Staking yields", group: "Data", kind: "read",
    description: "Liquid staking tokens on Solana (JitoSOL, mSOL, jupSOL, INF, bSOL and others): SOL value of one token, apy (a fraction, 0.07 = 7%, null when it can't be read honestly), tvl in SOL, and where each number came from.",
    input: obj({}),
    route: { method: "GET", path: "/api/markets/staking" },
  },
  {
    name: "get_stock_prices", title: "Tokenized stocks", group: "Data", kind: "read",
    description: "Prices of tokenized stocks on Solana (xStocks such as AAPLx, TSLAx, NVDAx, SPYx): onchain price in USD, real market price in USD from Yahoo (null if unavailable), gap (% the onchain price is above the real one) and liquidity.",
    input: obj({}),
    route: { method: "GET", path: "/api/markets/stocks" },
    shape: ({ stocks, ...d }) => ({ ...d, stocks: stocks.map(slim) }),
  },
  {
    name: "check_buyer_flow", title: "Who's buying", group: "Data", kind: "read",
    description: "Recent trades on a coin's biggest pool: buy and sell counts and USD totals, number of distinct buyers and sellers, a verdict (buying, selling or even), and the wallets with the biggest net buys (topIn) and net sells (topOut), in USD. Covers a few hundred of the latest trades only.",
    input: obj({ mint: mint("The coin's mint address") }, ["mint"]),
    route: { method: "GET", path: "/api/flow/trades" },
  },

  // ---------- Token ----------
  {
    name: "check_can_sell", title: "Can I sell?", group: "Token", kind: "read",
    description: "Check that a coin can be sold into SOL and what a sale does to the price. Give either a wallet (uses everything that wallet holds of the coin) or an amount (UI units, e.g. 1000000 tokens, not raw). Returns sellable, a live Jupiter quote (outLamports raw, impact %, route, fees) and a ladder showing how large a sale in USD stays under 1%, 5% and 10% price impact. Builds no transaction.",
    input: obj({
      mint: mint("The coin to sell"),
      wallet: wallet("A wallet that holds the coin: sells its whole balance. Use this or amount"),
      amount: { ...uiAmount, description: "How many tokens to sell, in UI units (not raw), e.g. 2500000. Use this or wallet" },
    }, ["mint"]),
    route: { method: "GET", path: "/api/flow/sell" },
  },

  // ---------- Calculators ----------
  {
    name: "get_fx_rates", title: "Currency rates", group: "Calculators", kind: "read",
    description: "Fiat exchange rates against USD. Returns { base: \"USD\", rates: { EUR: 0.9, ... }, updated } where each rate is how many units of that currency one USD buys.",
    input: obj({}),
    route: { method: "GET", path: "/api/markets/fx" },
  },
  {
    name: "get_price_history", title: "If I had bought", group: "Calculators", kind: "read",
    description: "A coin's price on a past day versus now, to work out what a buy would be worth today. Returns priceThen and priceNow (USD), solThen and solNow (USD), the first known trade time and the source. priceThen is null when no price exists for that day (before the coin traded, or older than 180 days for a small coin).",
    input: obj({
      mint: mint("The coin's mint address"),
      date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", patternHint: "a date like 2026-03-01", description: "Past day (UTC), YYYY-MM-DD" },
    }, ["mint", "date"]),
    route: { method: "GET", path: "/api/markets/history" },
  },

  // ---------- Wallets ----------
  {
    name: "get_wallet_wrapped", title: "Solana Wrapped", group: "Wallets", kind: "read",
    description: "A wallet's last 12 months on Solana from its newest 1,000 transactions: transaction and active-day counts, transactions per month, fees paid (lamports), swaps, coins traded, realised PnL totals with best and worst coin, top coins by trades and spam coins sent to it. SOL amounts are lamports. capped = true means the year was longer than the 1,000 transactions read.",
    input: obj({ address: wallet("The wallet address") }, ["address"]),
    route: { method: "GET", path: "/api/wrapped/year" },
  },

  // ---------- Privacy ----------
  {
    name: "check_wallet_privacy", title: "Privacy check", group: "Privacy", kind: "read",
    description: "How exposed a wallet is: whether its Privacy Rings deposits and withdrawals can be matched (linkability score, likely linked pairs), which wallet first funded it (and whether that is an exchange), its .sol primary name, the wallets it transfers with most, and plain advice for each finding.",
    input: obj({ address: wallet("The wallet address to check") }, ["address"]),
    route: { method: "GET", path: "/api/privacy/check" },
  },
  {
    name: "get_rings_activity", title: "Rings activity", group: "Privacy", kind: "read",
    description: "Privacy Rings activity over the last 24 hours from RingScan: deposits and withdrawals, top assets by value held (USD), which transfer size bands have the biggest crowd to hide in, and moves per hour of day.",
    input: obj({}),
    route: { method: "GET", path: "/api/privacy/rings" },
  },
  {
    name: "get_rings_config", title: "Rings network", group: "Privacy", kind: "read",
    description: "Which Solana cluster edgekit's Privacy Rings tools run on. Returns { cluster: \"mainnet\" | \"devnet\" }.",
    input: obj({}),
    route: { method: "GET", path: "/api/rings/config" },
  },
  {
    name: "create_proof_card", title: "Make a proof card", group: "Privacy", kind: "read", writes: true,
    description: "Make a shareable card that proves a wallet's trading results without showing its address. You sign a message with the wallet (no transaction, no funds move); edgekit checks the signature, reads the wallet's last 100 swaps and stores rounded totals under a card id. Needs at least one closed trade. Returns { id, existing }; the card is public at /#/proof/<id> and readable with get_proof_card.",
    input: obj({
      address: wallet("The wallet that signs and whose trades are proved"),
      nonce: { type: "string", pattern: "^[0-9a-f]{32}$", patternHint: "32 lowercase hex characters", description: "A fresh random 32-character lowercase hex string, used once" },
      ts: { type: "integer", minimum: 1, description: "Unix time in seconds when you signed. Must be within the last 5 minutes" },
      signature: { type: "string", maxLength: 100, pattern: "^[A-Za-z0-9+/]+={0,2}$", patternHint: "a base64 signature", description: "Base64 ed25519 signature of the message text given in `next`, by address" },
      label: { type: "string", pattern: "^@[A-Za-z0-9_]{1,31}$", patternHint: "an X handle like @name", description: "Optional X handle shown on the card" },
      coins: { type: "boolean", default: false, description: "List the coins and whole-percent returns on the card. This lets anyone find the wallet from public trade lists" },
    }, ["address", "nonce", "ts", "signature"]),
    route: { method: "POST", path: "/api/proof/card" },
    next: "First build the message and sign its UTF-8 bytes with the wallet's key (ed25519, base64 the 64-byte signature). The message is these lines joined by \\n: `edgekit proof card`, `Site: <host of the edgekit site you call, e.g. edgekit.example.com>`, `Sign to prove this wallet's trading results. The card shows totals, not your address.`, then only if coins is true `List my coins: yes. Listing coins lets anyone find your wallet from public trade lists.`, then only if label is set `Card for: <label>`, then `This doesn't send a transaction or move coins.`, `Nonce: <nonce>`, `Time: <ts as ISO 8601 with milliseconds, e.g. 2026-12-08T10:00:00.000Z>`. Pass the same nonce, ts, label and coins here. Sign again with a new nonce if it fails.",
  },
  {
    name: "get_proof_card", title: "Read a proof card", group: "Privacy", kind: "read",
    description: "Read a stored proof card by id: realised PnL (lamports, rounded to 2 figures), pct return, wins, closed trades, win rate, the weeks covered, the optional X label, and coins if the maker listed them. The wallet address is never stored.",
    input: obj({ id: { type: "string", pattern: "^[0-9a-f]{24}$", patternHint: "a 24-character card id", description: "The proof card id" } }, ["id"]),
    route: { method: "GET", path: "/api/proof/card/{id}" },
    map: () => ({}),
  },
];
