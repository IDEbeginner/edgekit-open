// Why did it fail?: a failed transaction's error and logs -> one plain reason and a fix. Pure, so it is tested on
// real mainnet error shapes (test/whyfail.test.js). Most Solana programs (pump.fun, PumpSwap, Jupiter, Raydium,
// Meteora) are Anchor programs that log "Error Code: X. Error Number: N. Error Message: M", which is read first.

const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", TOKEN22 = "TokenzQdBNbLqP5VEhdkAS6EHFLC1PE1Q6uYkbKBcAj";

// kind -> what the user sees. Kept short: the page shows the title big and the fix under it.
export const KINDS = {
  slippage: { title: "The price moved past your slippage", fix: "The coin moved between quote and landing. Retry, or raise slippage a little. Fast coins need more room than calm ones." },
  sol: { title: "Not enough SOL", fix: "The wallet didn't have enough SOL for the trade plus fees and account rent. Leave some SOL in the wallet, or trade a smaller amount." },
  tokens: { title: "Not enough tokens", fix: "The wallet tried to sell or send more than it holds, often after a balance changed (a partial sell, a transfer fee, or a second tab). Refresh the balance and retry." },
  compute: { title: "Ran out of compute", fix: "The transaction used more compute than its limit. Raise the compute unit limit, or let your wallet or app set it, then retry." },
  graduated: { title: "The coin already left its bonding curve", fix: "It graduated, so curve trades are closed. Trade it on PumpSwap or through a swap (Jupiter) instead." },
  frozen: { title: "The token account is frozen", fix: "The token's freeze authority froze this account, so it can't move or sell. Treat the coin as a likely scam." },
  expired: { title: "It expired before it landed", fix: "The network didn't take it in time. Resend with a higher priority fee." },
  busy: { title: "Too many transactions hit the same account", fix: "Others were writing to the same account at that moment. Retry." },
  exists: { title: "That account already exists", fix: "It tried to create an account that's already there, often a retry of something that already went through. Check the wallet before retrying." },
  owner: { title: "Wrong account for this token", fix: "A token account in the transaction belongs to someone else or to another token. The app built it wrong: try another route or app." },
  bot: { title: "A program in the route stopped it", fix: "A router or bot program in the path ran its own check (usually price or profit) and cancelled. Retry, or swap through another route." },
  other: { title: "A program refused the transaction", fix: "The error below is the program's own reason. Retry once; if it fails the same way, the app or route is the problem." },
};

const RULES = [
  ["graduated", /BondingCurveComplete|curve (?:is )?complete|already (?:migrated|graduated)|PoolMigrated|migrat(?:ed|ion) (?:already|complete)/i],
  ["slippage", /slippage|TooLittle(?:Sol|Tokens)?Received|TooMuchSolRequired|MinimumAmountOut|min_\w*_out|AmountOutBelowMinimum|ExceededSlippage|ExceedsDesiredSlippage|MaxAmountIn|max_\w*_in|PriceSlippageCheck|SlippageToleranceExceeded|ExceedSlippage/i],
  ["compute", /ComputationalBudgetExceeded|exceeded CUs meter|compute units?.*exceed/i],
  ["frozen", /frozen/i],
  ["sol", /insufficient lamports|InsufficientFundsForFee|InsufficientFundsForRent|ResultWithNegativeLamports|NotEnoughSol|InsufficientSol/i],
  ["tokens", /insufficient funds|InsufficientFunds|InsufficientBalance|NotEnoughTokens|amount exceeds balance/i],
  ["expired", /BlockhashNotFound|blockhash not found|expired/i],
  ["busy", /AccountInUse|AccountLoadedTwice|WouldExceed\w*Limit/i],
  ["exists", /already in use|AccountAlreadyInitialized|AccountAlreadyInUse/i],
  ["owner", /OwnerMismatch|MintMismatch|ConstraintTokenOwner|ConstraintTokenMint|owner does not match/i],
];

// Token program custom codes (spl-token TokenError) and System program codes worth naming.
const TOKEN_CODES = { 0: ["sol", "Account below rent-exempt minimum"], 1: ["tokens", "Insufficient funds"], 3: ["owner", "Mint mismatch"], 4: ["owner", "Owner mismatch"], 6: ["exists", "Account already in use"], 17: ["frozen", "Account is frozen"] };
const SYSTEM_CODES = { 0: ["exists", "Account already in use"], 1: ["sol", "Insufficient lamports"] };

// tx: getTransaction (json or jsonParsed). names: program id -> name (optional).
export function diagnose(tx, names = {}) {
  const meta = tx?.meta, err = meta?.err;
  if (!meta) return null;
  if (err == null) return { failed: false };
  const logs = meta.logMessages || [];
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey));
  const allKeys = [...keys, ...(meta.loadedAddresses?.writable || []), ...(meta.loadedAddresses?.readonly || [])];
  // Which program failed: the first "Program X failed" log is the innermost call that failed (the callers above it
  // log "failed" after it as the error bubbles up); else the top-level instruction.
  let program = null, index = null, raw = typeof err === "string" ? err : Object.keys(err)[0];
  for (const l of logs) { const m = /^Program (\w{32,44}) failed/.exec(l); if (m) { program = m[1]; break; } }
  let custom = null, inner = null;
  if (err.InstructionError) {
    [index, inner] = err.InstructionError;
    if (inner && typeof inner === "object" && "Custom" in inner) custom = inner.Custom;
    raw = typeof inner === "string" ? inner : custom != null ? `Custom ${custom}` : JSON.stringify(inner);
    if (!program) { const ix = tx.transaction?.message?.instructions?.[index]; program = ix?.programId || (ix?.programIdIndex != null ? allKeys[ix.programIdIndex] : null); }
  }
  // Anchor's own log line names the error.
  let code = null, message = null;
  for (const l of logs) { const m = /Error Code: (\w+)\. Error Number: (\d+)\. Error Message: (.*?)\.?$/.exec(l); if (m) { code = m[1]; message = m[3]; custom ??= Number(m[2]); } }
  if (!message) { const l = logs.find((x) => /^Program log: (?:Error|error): /.test(x) && !/Unknown$/.test(x)); if (l) message = l.replace(/^Program log: (?:Error|error): /, ""); }
  let kind = null, label = code;
  if (custom != null && (program === TOKEN || program === TOKEN22) && TOKEN_CODES[custom]) [kind, label] = TOKEN_CODES[custom];
  else if (custom != null && program === SYSTEM && SYSTEM_CODES[custom]) [kind, label] = SYSTEM_CODES[custom];
  const text = [code, message, raw, typeof err === "string" ? err : JSON.stringify(err), ...logs.filter((l) => /rror|failed|insufficient|exceed|frozen/i.test(l))].filter(Boolean).join(" ");
  if (!kind) kind = RULES.find(([, re]) => re.test(text))?.[0] || null;
  // An unnamed custom error from a program we don't know and with no message is almost always a bot or router check.
  if (!kind) kind = custom != null && !code && !message && program && !names[program] ? "bot" : "other";
  return {
    failed: true, kind, ...KINDS[kind],
    program: program ? { id: program, name: names[program] || null } : null,
    code: label || null, number: custom, message: message || null, raw,
  };
}

// A wallet's recent signatures (getSignaturesForAddress rows) + the failed ones' transactions -> a summary.
// fee counts only where the wallet paid it (first account key). Never-landed transactions aren't in history: they cost nothing.
export function summarize(wallet, sigs, failedTxs, names = {}) {
  const failed = sigs.filter((s) => s.err != null);
  const rows = failedTxs.filter(Boolean).map(({ signature, tx }) => {
    const d = diagnose(tx, names) || { kind: "other", ...KINDS.other };
    const keys = (tx?.transaction?.message?.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey));
    return { signature, time: tx?.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, fee: keys[0] === wallet ? String(tx?.meta?.fee ?? 0) : "0", ...d };
  });
  const byKind = {};
  for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + 1;
  return {
    wallet, checked: sigs.length, failed: failed.length, read: rows.length,
    feesLamports: rows.reduce((a, r) => a + BigInt(r.fee), 0n).toString(),
    reasons: Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count, title: KINDS[kind].title, fix: KINDS[kind].fix })),
    rows,
  };
}
