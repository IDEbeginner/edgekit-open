// Fair giveaway (/api/draw?slot=): the chain facts a draw needs. Without a slot: the current slot. With one: the first
// finalized block at or after it (a slot can be skipped), so everyone who checks a draw gets the same blockhash.
import { HttpError } from "./http.js";
import { rpcCall } from "./rpc.js";

const FINAL = { commitment: "finalized" };
export async function draw(req, env, url, { limited, json }) {
  if (req.method !== "GET") throw new HttpError(405, "Use GET.");
  const q = url.searchParams.get("slot");
  await limited(env, req, "draw");
  if (q == null) return json({ slot: await rpcCall(env, "getSlot", [{ commitment: "confirmed" }]) });
  const slot = Number(q);
  if (!/^\d{1,12}$/.test(q) || !(slot > 0)) throw new HttpError(400, "That isn't a valid slot.");
  const now = await rpcCall(env, "getSlot", [FINAL]);
  if (now < slot) return json({ pending: true, slot, now });
  const [block] = (await rpcCall(env, "getBlocksWithLimit", [slot, 1, FINAL])) || [];
  if (block == null) return json({ pending: true, slot, now });
  const b = await rpcCall(env, "getBlock", [block, { encoding: "json", transactionDetails: "none", rewards: false, maxSupportedTransactionVersion: 1, ...FINAL }]);
  if (!b?.blockhash) throw new HttpError(502, "Couldn't read that block right now. Try again in a moment.");
  return json({ slot, block, blockhash: b.blockhash, time: b.blockTime ?? null }, 200, { "cache-control": "public, max-age=3600" });
}
