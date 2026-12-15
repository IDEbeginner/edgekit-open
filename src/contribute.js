// Contribute page: POST /api/suggest stores a tool idea or fix privately for the owner (scripts/suggestions.mjs).
import { HttpError, json, body, limited } from "./http.js";

const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const PER_DAY = 5;

export function cleanSuggestion(b) {
  const s = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) : "");
  const kind = ["tool", "fix", "other"].includes(b?.kind) ? b.kind : null;
  const title = s(b?.title, 120), details = s(b?.details, 2000), contact = s(b?.contact, 100) || null;
  if (!kind) throw new HttpError(400, "Pick what kind of suggestion this is.");
  if (title.length < 4) throw new HttpError(400, "Give it a short title.");
  if (details.length < 10) throw new HttpError(400, "Add a sentence or two on what it should do.");
  return { kind, title, details, contact };
}

export async function suggest(req, env) {
  await limited(env, req, "suggest");
  const b = await body(req, 8_000);
  if (b?.website) return json({ ok: true }); // honeypot: bots fill every field
  const v = cleanSuggestion(b);
  if (!env.DB) throw new HttpError(503, "Suggestions are offline right now.");
  const ip = await sha("suggest:" + (req.headers.get("cf-connecting-ip") || "local")), now = Date.now();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE ip_hash = ? AND created > ?").bind(ip, now - 86_400_000).first();
  if (n >= PER_DAY) throw new HttpError(429, "Thanks! That's the daily limit. Send more tomorrow.");
  await env.DB.prepare("INSERT INTO suggestions (kind, title, details, contact, ip_hash, created) VALUES (?, ?, ?, ?, ?, ?)").bind(v.kind, v.title, v.details, v.contact, ip, now).run();
  return json({ ok: true });
}
