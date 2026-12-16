// Copycat check: coins that share a ticker or name, side by side (server: src/copycat.js). Read-only.
(() => {
  const { $, esc, icon, fmt, api, alive, skeleton, copyBtn } = B;
  const CSS = `<style id="cc-css">
    .cc-form{display:flex;gap:8px;padding:10px}.cc-form .input{flex:1;min-width:0}
    #ccOut{display:flex;flex-direction:column;gap:12px;margin-top:12px}#ccOut .card+.card{margin-top:0}
    .cc-coin{padding:14px 0;border-bottom:1px solid var(--line)}.cc-coin:last-child{border-bottom:0;padding-bottom:0}
    .cc-top{display:flex;align-items:center;gap:10px;min-width:0}.cc-top .row-main{flex:1;min-width:0}
    .cc-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.cc-tags:empty{display:none}
    .cc-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:10px;font-size:13px}.cc-facts span{display:block;color:var(--faint);font-size:12px}
    @media (max-width:460px){.cc-facts{grid-template-columns:1fr 1fr}}
  </style>`;
  const notice = (kind, html) => `<div class="notice ${kind}">${icon("circle-alert")}<div>${html}</div></div>`;
  const span = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? "under a minute" : m < 90 ? `${m} minute${m === 1 ? "" : "s"}` : m < 2880 ? `${Math.round(m / 60)} hours` : `${Math.round(m / 1440).toLocaleString("en-US")} days`; };

  B.tool({
    id: "copycat", group: "Token", title: "Copycat check", desc: "Find every coin with the same ticker and compare them", icon: "copy", order: 12,
    render(root, arg) {
      if (!document.getElementById("cc-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Copycat check</h1>
        <p class="page-sub">Anyone can reuse a ticker. Enter one, or paste a coin, to see every match side by side before you buy.</p>
        <form class="cc-form card"><input class="input" id="ccQ" maxlength="64" placeholder="Ticker or coin address" autocomplete="off" spellcheck="false" aria-label="Ticker or coin address"><button class="btn" type="submit">${icon("search")}Check</button></form><div id="ccOut"></div></div>`;
      const out = $("#ccOut", root), input = $("#ccQ", root);
      let run = 0;
      $("form", root).onsubmit = (e) => { e.preventDefault(); look(input.value.trim()); };
      if (arg) { input.value = arg; look(arg); }

      async function look(q) {
        const me = ++run;
        if (!q) { out.innerHTML = notice("warn", "Enter a ticker or paste a coin address."); return; }
        history.replaceState(null, "", `#/copycat/${encodeURIComponent(q)}`);
        out.innerHTML = `<div class="card">${skeleton(5)}</div>`;
        let r;
        try { r = await api(`/api/copycat?q=${encodeURIComponent(q)}`); }
        catch (e) {
          if (!alive(root) || me !== run) return;
          out.innerHTML = notice("err", `${esc(e.message)} <button class="btn btn-ghost btn-sm" data-retry>Try again</button>`);
          $("[data-retry]", out).onclick = () => look(q);
          return;
        }
        if (alive(root) && me === run) paint(r);
      }
      function paint(r) {
        const t = r.target, others = r.total - (t ? 1 : 0);
        if (!r.total || (t && !others)) { out.innerHTML = `<div class="card"><div class="empty">${t ? `No other coin called ${esc(t.symbol || t.name)} turned up.` : "No coin with that ticker or name turned up."} A brand new coin can take a minute to be listed.</div></div>`; return; }
        const p = r.place;
        const lead = !t ? `<span class="label">Coins with this ticker or name</span><div class="big">${r.total}</div>`
          : `<span class="label">Other coins using ${esc(t.symbol || t.name)}</span><div class="big">${others}</div>${p ? `<p class="muted" style="margin:4px 0 0">${p.n === 1 ? "Yours is the oldest of the ones we can date." : `Yours is number ${p.n} of ${p.of} by launch date, ${span(p.afterFirst)} after the first.`}</p>` : ""}`;
        const tag = (c) => [c.mint === r.oldest && "Oldest found", c.mint === r.liquid && "Most liquidity", c.mint === r.held && "Most holders", c.verified && "Verified on Jupiter", c.match === "name" && "Same name, other ticker"].filter(Boolean).map((x) => `<span class="tag">${x}</span>`).join("");
        out.innerHTML = `<div class="card">${lead}</div>
          ${r.partial ? notice("warn", "One of our two coin lists didn't answer, so some matches may be missing.") : ""}
          <div class="card">${r.rows.map((c) => `<div class="cc-coin"><div class="cc-top">${B.avatar(c)}<div class="row-main"><div class="row-name">${esc(c.symbol || "?")} <span class="muted">${esc(c.name || "")}</span></div><div class="row-sub">${copyBtn(c.mint)}</div></div>${t && c.mint === t.mint ? `<span class="tag">Yours</span>` : `<a class="btn btn-ghost btn-sm" href="#/check/${esc(c.mint)}">Check</a>`}</div>
            <div class="cc-tags">${tag(c)}</div>
            <div class="cc-facts num"><div><span>Liquidity</span>${fmt.usd(c.liquidity)}</div><div><span>Market cap</span>${fmt.usd(c.mcap)}</div><div><span>Holders</span>${c.holders == null ? "–" : fmt.num(c.holders)}</div><div><span>Launched</span>${c.created ? esc(fmt.ago(c.created)) + " ago" : "–"}</div></div></div>`).join("")}
            ${r.total > r.rows.length ? `<p class="note" style="margin:12px 0 0">Showing the ${r.rows.length} with the most liquidity, of ${r.total}.</p>` : ""}</div>
          <p class="note">This compares coins. It doesn't say which one is official: the oldest or biggest isn't always the real one. Get the address from the project's own site or X account. The list comes from pump.fun and Jupiter and can miss some.</p>`;
      }
    },
  });
})();
