// "Ask edgekit": a chat that answers with edgekit's own read-only agent tools (src/agent).
// It never builds a transaction: for anything the user would sign it links the tool page (#/<id>) instead.
import { HttpError, json, body } from "./http.js";
import { TOOLS, callTool, APP_TOOLS } from "./agent/index.js";
import { publicSchema } from "./agent/schema.js";

export const ASK_MODEL = "@cf/zai-org/glm-5.3";
// Read tools only. Order = what people ask most.
export const ASK_TOOLS = ["get_trending", "get_new_coins", "search_coins", "get_coin", "token_check", "get_holders", "get_dev_history", "check_can_sell", "get_prices", "get_sol_price", "swap_quote", "get_price_history", "get_github_fees", "why_did_it_fail", "get_coin_lore", "check_larp"];
const MAX_TURNS = 12, MAX_CHARS = 1500, MAX_ROUNDS = 4, MAX_RESULT = 6000;

const system = () => `You are edgekit's assistant on edgekit.app, a free site with every Solana tool in one place. Today is ${new Date().toISOString().slice(0, 10)}.
Answer in plain sentences, briefly. Don't mention tool or function names. Use the tools for any live data (coins, prices, trending, safety); never make up numbers, mints or tickers. Say what you checked.
Write coin amounts in USD like $12.3k or $1.2M. Name coins by ticker ($WIF) and give the mint when it helps.
You cannot sign or send anything and cannot see the user's wallet. For an action (swap, launch a coin, burn, reclaim rent, send to many wallets...) say in one or two sentences that you can't sign for them, how to do it there, and link the page as a markdown link, e.g. "Open [Swap](#/swap), pick SOL to USDC, enter 1 and sign in your wallet." You can add a quote from the tools.
Never call a coin safe or a good buy and never say it will go up. For a safety question list what the check passed and what it flagged, then say it is not a guarantee. No financial advice.
Pages on the site (link as #/<id>): ${APP_TOOLS.map((t) => `${t.id}=${t.title}`).join(", ")}.`;

const toolDefs = () => ASK_TOOLS.filter((n) => TOOLS.has(n)).map((n) => {
  const d = TOOLS.get(n);
  return { type: "function", function: { name: n, description: String(d.description).slice(0, 400), parameters: publicSchema(d.input) } };
});

// Workers AI returns either {response, tool_calls:[{name, arguments}]} or an OpenAI-style {choices:[{message}]}.
function readModel(r) {
  const m = r?.choices?.[0]?.message;
  const calls = (m?.tool_calls || r?.tool_calls || []).map((c) => {
    const f = c.function || c, a = f.arguments;
    let args = {}; try { args = typeof a === "string" ? JSON.parse(a || "{}") : a || {}; } catch { args = {}; }
    return { name: f.name, args };
  });
  const text = m?.content ?? (typeof r?.response === "string" ? r.response : r?.response ? JSON.stringify(r.response) : "");
  return { calls, text: String(text || "").trim() };
}

// The model misreads long raw numbers (82940757 read as $8.3M), so money and % fields go in already written out.
const usd = (n) => "$" + (Math.abs(n) >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : Math.abs(n) >= 1 ? n.toFixed(2) : String(+n.toPrecision(3)));
export function readable(v, k = "") {
  if (Array.isArray(v)) return v.map((x) => readable(x, k));
  // GitHub fee coins: pending is raw units of the quote; for SOL write it out like the lamports fields.
  if (v && typeof v === "object" && !Array.isArray(v) && v.quote === "So11111111111111111111111111111111111111112" && /^\d+$/.test(String(v.pending))) v = { ...v, pending: `${(Number(v.pending) / 1e9).toFixed(4)} SOL` };
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, readable(x, kk)]));
  if (/lamports$/i.test(k) && /^\d+$/.test(String(v))) return `${(Number(v) / 1e9).toFixed(4)} SOL`;
  if (typeof v !== "number" || !Number.isFinite(v)) return v;
  if (/^(mcap|fdv|liquidity|vol|buyVol|sellVol|vol\w*|price|usd|marketCap)$/i.test(k)) return usd(v);
  if (/^(change\w*|top10|dev|devBalance|organic\w*)$/i.test(k)) return `${+v.toFixed(2)}%`;
  return v;
}

export function cleanMessages(list) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, "Ask something first.");
  const out = list.slice(-MAX_TURNS).map((m) => {
    if (!m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string") throw new HttpError(400, "That chat history isn't valid.");
    return { role: m.role, content: m.content.slice(0, MAX_CHARS) };
  });
  if (out[out.length - 1].role !== "user" || !out[out.length - 1].content.trim()) throw new HttpError(400, "Ask something first.");
  return out;
}

export async function ask(req, env, ctx, url, route) {
  if (env.AIRL) { const { success } = await env.AIRL.limit({ key: `ask:${req.headers.get("cf-connecting-ip") || "local"}` }); if (!success) throw new HttpError(429, "Slow down a little and try again in a minute."); }
  if (!env.AI) throw new HttpError(503, "The assistant is offline right now.");
  const b = await body(req, 40_000);
  const messages = [{ role: "system", content: system() }, ...cleanMessages(b.messages)];
  const tools = toolDefs(), used = [];
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const r = await env.AI.run(ASK_MODEL, { messages, ...(round < MAX_ROUNDS ? { tools } : {}), max_tokens: 900, temperature: 0.3 });
    const { calls, text } = readModel(r);
    if (!calls.length || round === MAX_ROUNDS) return json({ reply: text || "I couldn't work that out. Try asking another way.", used });
    messages.push({ role: "assistant", content: "", tool_calls: calls.map((c, i) => ({ id: `c${round}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
    for (const [i, c] of calls.slice(0, 4).entries()) {
      let out;
      if (!ASK_TOOLS.includes(c.name)) out = { error: "That tool isn't available here." };
      else { try { out = await callTool(c.name, c.args, { req, env, ctx, url, route }); used.push(c.name); } catch (e) { out = { error: e?.message || "failed" }; } }
      messages.push({ role: "tool", tool_call_id: `c${round}_${i}`, name: c.name, content: JSON.stringify(readable(out)).slice(0, MAX_RESULT) });
    }
  }
}
