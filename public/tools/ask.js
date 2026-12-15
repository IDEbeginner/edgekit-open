// Ask edgekit: chat that answers with edgekit's read-only tools (server: src/ask.js). It never signs anything;
// for actions it links the tool page. The chat lives in sessionStorage so a refresh keeps it.
(() => {
  const { $, esc, icon, post } = B;

  document.head.insertAdjacentHTML("beforeend", `<style>
    .ask{display:flex;flex-direction:column;gap:14px;max-width:760px}
    .ask-log{display:flex;flex-direction:column;gap:12px}
    .ask-m{padding:11px 14px;border-radius:12px;line-height:1.55;font-size:14.5px;white-space:pre-wrap;overflow-wrap:anywhere;max-width:92%}
    .ask-m.u{align-self:flex-end;background:var(--g1);box-shadow:0 0 0 1px var(--line2)}
    .ask-m.a{align-self:flex-start;box-shadow:0 0 0 1px var(--line)}
    .ask-m a{color:var(--brand-text);text-decoration:underline;text-underline-offset:2px}
    .ask-m code{font:12.5px var(--mono);background:var(--g1);padding:1px 5px;border-radius:5px}
    .ask-used{display:block;margin-top:8px;font-size:12px;color:var(--faint)}
    .ask-form{display:flex;gap:8px;position:sticky;bottom:12px}
    .ask-form .input{flex:1;height:46px;font-size:15px}
    .ask-form .btn{height:46px}
    .ask-chips{display:flex;flex-wrap:wrap;gap:8px}
    .ask-chips button{all:unset;cursor:pointer;padding:8px 12px;border-radius:999px;box-shadow:0 0 0 1px var(--line2);font-size:13px;color:var(--soft)}
    .ask-chips button:hover{color:var(--text);background:var(--g1)}
    .ask-dots::after{content:"Checking…";color:var(--faint)}
  </style>`);

  const EXAMPLES = ["What's trending on Solana right now?", "New pump.fun coins over $50k market cap", "Is this coin safe? (paste a CA)", "How much SOL do I get for 100 USDC?", "How do I launch a coin?"];
  const KEY = "ask-chat";
  const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { return []; } };

  // Plain text with **bold**, `code`, [text](#/page or https://) links and bare #/page links. Everything else escaped.
  const fmtText = (t) => esc(t)
    .replace(/\[([^\]]{1,80})\]\(((?:#\/|https:\/\/)[^)\s]{1,300})\)/g, (_, a, h) => `<a href="${h}"${h.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${a}</a>`)
    .replace(/(^|\s)(#\/[a-z0-9-]{2,40})/g, '$1<a href="$2">$2</a>')
    .replace(/\*\*([^*]{1,200})\*\*/g, "<b>$1</b>")
    .replace(/`([^`]{1,120})`/g, "<code>$1</code>");

  const NAMES = { get_trending: "trending", get_new_coins: "new coins", search_coins: "search", get_coin: "coin data", token_check: "token check", get_holders: "holders", get_dev_history: "dev history", check_can_sell: "sell check", get_prices: "prices", get_sol_price: "SOL price", swap_quote: "swap quote", get_price_history: "price history" };

  B.tool({
    id: "ask", group: "Discover", title: "Ask edgekit", icon: "message-square", order: 5,
    desc: "Ask anything about Solana coins in plain English. Answers use live data.",
    render(root) {
      let chat = load(), busy = false;
      root.innerHTML = `<h1 class="page-h">Ask edgekit</h1>
        <p class="page-sub">Ask about any Solana coin in plain English. It checks live data with edgekit's own tools: trending, new coins, safety checks, holders, prices and swap quotes. It can't move your coins; for a swap or a launch it links the right page.</p>
        <div class="ask"><div class="ask-log"></div><div class="ask-chips"></div>
        <form class="ask-form"><input class="input" maxlength="1500" placeholder="Ask about a coin, a CA or what's moving" aria-label="Your question" autocomplete="off"><button class="btn" type="submit" aria-label="Send">${icon("send")}</button></form></div>`;
      const log = $(".ask-log", root), chips = $(".ask-chips", root), form = $(".ask-form", root), input = $("input", form);
      const paint = () => {
        log.innerHTML = chat.map((m) => `<div class="ask-m ${m.role === "user" ? "u" : "a"}">${m.role === "user" ? esc(m.content) : fmtText(m.content)}${m.used?.length ? `<span class="ask-used">Checked: ${esc([...new Set(m.used.map((u) => NAMES[u] || u))].join(", "))}</span>` : ""}</div>`).join("")
          + (busy ? `<div class="ask-m a ask-dots"></div>` : "");
        chips.innerHTML = chat.length ? `<button type="button" data-clear>New chat</button>` : EXAMPLES.map((q) => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join("");
        sessionStorage.setItem(KEY, JSON.stringify(chat.slice(-20)));
      };
      const send = async (q) => {
        q = q.trim(); if (!q || busy) return;
        if (/paste a CA\)$/.test(q)) { input.value = "Is this coin safe? "; input.focus(); return; }
        chat.push({ role: "user", content: q }); busy = true; input.value = ""; paint();
        try {
          const r = await post("/api/ask", { messages: chat.slice(-12).map(({ role, content }) => ({ role, content })) });
          chat.push({ role: "assistant", content: r.reply, used: r.used });
        } catch (e) { chat.push({ role: "assistant", content: e.message || "Something went wrong. Try again." }); }
        busy = false; paint(); input.focus();
        log.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      };
      form.onsubmit = (e) => { e.preventDefault(); send(input.value); };
      chips.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.clear != null) { chat = []; paint(); input.focus(); } else send(b.dataset.q); };
      paint();
    },
  });
})();
