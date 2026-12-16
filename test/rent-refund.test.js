// Rent refund: which accounts qualify, the live minimum, the instruction bytes, and the route end to end on a fake RPC.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { ACCOUNT_SIZE, AccountLayout, NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { tools, whyNoExcess, withdrawExcessIx, worthIt, onlyWalletSigns, CU, PRICE, MAX_EXCESS, MAX_TX } from "../src/tools.js";
import { body, limited, refuseBlocked, json } from "../src/http.js";

const BH = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const key = () => Keypair.generate().publicKey;
const wallet = key(), OLD = 2_039_280; // 165 bytes at 6,960 lamports a byte
const rent = (perByte) => (bytes) => (bytes + 128) * perByte;

const account = ({ owner = wallet, mint = key(), amount = 5n, lamports = OLD, state = 1, native = false, t22 = false } = {}) => {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode({ mint, owner, amount, delegateOption: 0, delegate: PublicKey.default, state, isNativeOption: native ? 1 : 0, isNative: native ? 2_039_280n : 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default }, data);
  return { pubkey: key().toBase58(), t22, account: { data: [data.toString("base64"), "base64"], owner: (t22 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID).toBase58(), lamports, executable: false } };
};

async function call(accounts, perByte, asked = []) {
  const real = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { method, params, id } = JSON.parse(init.body); asked.push([method, params]);
    const result = method === "getTokenAccountsByOwner" ? { value: accounts.filter((a) => a.t22 === (params[1].programId === TOKEN_2022_PROGRAM_ID.toBase58())) }
      : method === "getMinimumBalanceForRentExemption" ? rent(perByte)(params[0])
      : method === "getLatestBlockhash" ? { value: { blockhash: BH } } : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json" } });
  };
  try {
    const req = new Request("http://x/api/tools/excess", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: wallet.toBase58() }) });
    return await (await tools(req, { SOLANA_RPC_URL: "http://rpc.test" }, new URL(req.url), { body, limited: async () => {}, refuseBlocked, json })).json();
  } finally { globalThis.fetch = real; }
}
const decode = (b64) => {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  return { tx, ixs: TransactionMessage.decompile(tx.message).instructions };
};

test("instruction: one byte 38; account and wallet writable, only the wallet signs", () => {
  const a = key(), ix = withdrawExcessIx(a, wallet, TOKEN_PROGRAM_ID);
  assert.deepEqual([...ix.data], [38]);
  assert.deepEqual(ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), [[a.toBase58(), false, true], [wallet.toBase58(), false, true], [wallet.toBase58(), true, false]]);
});

test("whyNoExcess: keeps held and frozen accounts; leaves out empty, wrapped SOL and other owners", () => {
  const base = { owner: wallet, amount: 1n, isFrozen: false, isNative: false, closeAuthority: null, tlvData: Buffer.alloc(0) };
  assert.equal(whyNoExcess(base, wallet), null);
  assert.equal(whyNoExcess({ ...base, isFrozen: true }, wallet), null);
  assert.equal(whyNoExcess({ ...base, amount: 0n }, wallet), "empty", "Reclaim rent returns all of it");
  assert.equal(whyNoExcess({ ...base, amount: 0n, isFrozen: true }, wallet), null, "empty but can't be closed: still has surplus");
  assert.equal(whyNoExcess({ ...base, isNative: true }, wallet), "wrapped");
  assert.equal(whyNoExcess({ ...base, owner: key() }, wallet), "owner");
});

test("worthIt: biggest first, drops what costs more than it returns", () => {
  const cost = BigInt(CU.excess * PRICE) / 1_000_000n;
  assert.deepEqual(worthIt([{ surplus: cost }, { surplus: 5n + cost }, { surplus: -9n }, { surplus: 0n }, { surplus: 900n + cost }]).map((r) => r.surplus - cost), [900n, 5n]);
});

test("route: surplus is the balance above the live minimum, for both token programs", async () => {
  const held = account(), t22 = account({ t22: true, lamports: OLD + 7 }), empty = account({ amount: 0n }), wrapped = account({ native: true, mint: NATIVE_MINT, lamports: 9e9 });
  const asked = [], r = await call([held, t22, empty, wrapped], 2575, asked);
  assert.equal(r.summary.count, 2);
  assert.equal(r.summary.lamports, String(2 * 1_284_805 + 7));
  assert.deepEqual(r.summary.skipped, { empty: 1, wrapped: 1 });
  assert.deepEqual(r.summary.accounts.map((a) => a.address), [t22.pubkey, held.pubkey]);
  assert.equal(asked.filter(([m]) => m === "getMinimumBalanceForRentExemption").length, 1, "once per account size");
  assert.equal(r.txs.length, 1);
  assert.ok(onlyWalletSigns(r.txs[0], wallet.toBase58()));
  const ixs = decode(r.txs[0]).ixs.slice(2); // after the two compute budget instructions
  assert.deepEqual(ixs.map((i) => [i.programId.toBase58(), [...i.data], i.keys[0].pubkey.toBase58(), i.keys[1].pubkey.toBase58()]), [
    [TOKEN_2022_PROGRAM_ID.toBase58(), [38], t22.pubkey, wallet.toBase58()],
    [TOKEN_PROGRAM_ID.toBase58(), [38], held.pubkey, wallet.toBase58()],
  ]);
});

test("route: follows the next rent steps, and builds nothing when there is no surplus", async () => {
  assert.equal((await call([account()], 696)).summary.lamports, "1835352");
  const r = await call([account()], 6960);
  assert.deepEqual([r.txs.length, r.summary.count, r.summary.lamports, r.summary.fees], [0, 0, "0", "0"]);
});

test("route: a surplus smaller than the network fee isn't offered", async () => {
  const r = await call([account({ lamports: rent(2575)(165) + 4_000 })], 2575);
  assert.deepEqual([r.txs.length, r.summary.count], [0, 0]);
});

test("route: 230 accounts: 200 now, 30 more, each once, every transaction fits and returns more than it costs", async () => {
  const r = await call(Array.from({ length: 230 }, () => account()), 2575);
  assert.equal(r.summary.count, MAX_EXCESS); assert.equal(r.summary.more, 30);
  const seen = r.txs.flatMap((t) => { assert.ok(Buffer.from(t, "base64").length <= MAX_TX); return decode(t).ixs.slice(2).map((i) => i.keys[0].pubkey.toBase58()); });
  assert.equal(new Set(seen).size, MAX_EXCESS); assert.equal(seen.length, MAX_EXCESS);
  assert.ok(BigInt(r.summary.lamports) > BigInt(r.summary.fees));
});
