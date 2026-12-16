// Why did it fail?: diagnose() on error shapes seen on mainnet (2026-12-16) and the common runtime errors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnose, summarize } from "../src/whyfail.js";
import { PROGRAMS } from "../src/data.js";

const AMM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", SYS = "11111111111111111111111111111111";
const W = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const tx = (err, logs = [], keys = [W], ixs = [], fee = 5000) => ({ blockTime: 1, meta: { err, logMessages: logs, fee }, transaction: { message: { accountKeys: keys, instructions: ixs } } });

test("mainnet PumpSwap buy slippage (Anchor 6040) reads as slippage on PumpSwap", () => {
  const d = diagnose(tx({ InstructionError: [8, { Custom: 6040 }] }, [
    "Program log: AnchorError thrown in programs/pump-amm/src/instructions/swap/trade_v2.rs:816. Error Code: BuySlippageBelowMinBaseAmountOut. Error Number: 6040. Error Message: buy: slippage - would buy less tokens than expected min_base_amount_out.",
    `Program ${AMM} failed: custom program error: 0x1798`]), PROGRAMS);
  assert.equal(d.kind, "slippage");
  assert.equal(d.program.name, "PumpSwap");
  assert.equal(d.code, "BuySlippageBelowMinBaseAmountOut");
  assert.equal(d.number, 6040);
});

test("mainnet unknown bot program with 'Error: Unknown' reads as a route/bot check", () => {
  const d = diagnose(tx({ InstructionError: [4, { Custom: 1001 }] }, ["Program log: Error: Unknown", "Program 4i9Z2N9zbMScC63eUGCmw5JrbZDv2dhJ3dstNtAcNjAv failed: custom program error: 0x3e9"]), PROGRAMS);
  assert.equal(d.kind, "bot");
  assert.equal(d.program.id, "4i9Z2N9zbMScC63eUGCmw5JrbZDv2dhJ3dstNtAcNjAv");
});

test("mainnet nested failure names the innermost program (Meteora DLMM), not its caller", () => {
  const d = diagnose(tx({ InstructionError: [4, { Custom: 6036 }] }, [
    "Program log: AnchorError occurred. Error Code: BitmapExtensionAccountIsNotProvided. Error Number: 6036. Error Message: Bitmap extension account is not provided.",
    "Program LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo failed: custom program error: 0x1794",
    "Program 5qRjwEhJz61UUKuFCkzCvYgHKRQPzeiAp9Uo3Hy4CEyB failed: custom program error: 0x1794"]), PROGRAMS);
  assert.equal(d.program.name, "Meteora DLMM");
  assert.equal(d.kind, "other");
  assert.match(d.message, /Bitmap extension/);
});

test("pump.fun curve errors: TooMuchSolRequired is slippage, BondingCurveComplete is graduated", () => {
  const a = diagnose(tx({ InstructionError: [3, { Custom: 6002 }] }, ["Program log: AnchorError thrown in programs/pump/src/lib.rs:1. Error Code: TooMuchSolRequired. Error Number: 6002. Error Message: slippage: Too much SOL required to buy the given amount of tokens..", `Program ${PUMP} failed: custom program error: 0x1772`]), PROGRAMS);
  assert.equal(a.kind, "slippage");
  const b = diagnose(tx({ InstructionError: [3, { Custom: 6005 }] }, ["Program log: AnchorError thrown in programs/pump/src/lib.rs:1. Error Code: BondingCurveComplete. Error Number: 6005. Error Message: The bonding curve has completed and liquidity migrated to raydium..", `Program ${PUMP} failed: custom program error: 0x1775`]), PROGRAMS);
  assert.equal(b.kind, "graduated");
});

test("Token program custom 1 is not enough tokens; custom 17 frozen; System custom 1 not enough SOL", () => {
  const t = (code, prog) => diagnose(tx({ InstructionError: [2, { Custom: code }] }, [`Program ${prog} failed: custom program error: 0x${code.toString(16)}`]), PROGRAMS).kind;
  assert.equal(t(1, TOKEN), "tokens");
  assert.equal(t(17, TOKEN), "frozen");
  assert.equal(t(1, SYS), "sol");
  // Without a failed log line the top-level instruction's program is used.
  const d = diagnose(tx({ InstructionError: [0, { Custom: 1 }] }, [], [W, SYS], [{ programIdIndex: 1 }]), PROGRAMS);
  assert.equal(d.program.name, "System");
  assert.equal(d.kind, "sol");
});

test("runtime errors: compute, fee, account in use", () => {
  assert.equal(diagnose(tx({ InstructionError: [2, "ComputationalBudgetExceeded"] })).kind, "compute");
  assert.equal(diagnose(tx("InsufficientFundsForFee")).kind, "sol");
  assert.equal(diagnose(tx({ InsufficientFundsForRent: { account_index: 1 } })).kind, "sol");
  assert.equal(diagnose(tx("AccountInUse")).kind, "busy");
  assert.equal(diagnose(tx(null)).failed, false);
});

test("summarize: counts failures, sums only fees this wallet paid, ranks reasons", () => {
  const sigs = [{ signature: "a", err: null }, { signature: "b", err: {} }, { signature: "c", err: {} }, { signature: "d", err: {} }];
  const slip = (payer) => tx({ InstructionError: [1, { Custom: 6040 }] }, ["Program log: Error Code: X. Error Number: 6040. Error Message: slippage exceeded."], [payer], [], 105000);
  const s = summarize(W, sigs, [{ signature: "b", tx: slip(W) }, { signature: "c", tx: slip(W) }, { signature: "d", tx: slip("Other111111111111111111111111111111111111") }], PROGRAMS);
  assert.equal(s.checked, 4);
  assert.equal(s.failed, 3);
  assert.equal(s.feesLamports, "210000");
  assert.equal(s.reasons[0].kind, "slippage");
  assert.equal(s.reasons[0].count, 3);
});
