// Discover: feeds and the coin page.
(() => {
  const { $, esc, icon, fmt, api, coinRow, skeleton, alive, avatar, copyBtn } = B;

  // Layout only: colours, fonts and radii come from style.css.
  document.head.insertAdjacentHTML("beforeend", `<style>
    .dc-seg{margin-bottom:14px}
    .dc-list{padding:6px}
    .dc-grid>*,.dc-grid .coin-head>div{min-width:0}
    .dc-grid .coin-head h1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .dc-sym{font-weight:500}
    .dc-desc{margin:0 0 14px;overflow-wrap:break-word}
    .dc-ext{display:flex;flex-wrap:wrap;gap:0 16px;margin-top:8px}
    .dc-ext a{display:inline-flex;align-items:center;gap:5px;min-height:32px;min-width:32px;color:var(--muted);font-size:13px;transition:color .15s}
    .dc-ext a:hover{color:var(--text)}
    .dc-ext .i{width:12px;height:12px}
  </style>`);

  function feedPage({ id, title, desc, icon: ic, order, kinds }) {
    B.tool({
      id, group: "Discover", title, desc, icon: ic, order,
      render(root) {
        let kind = kinds[0][0];
        root.innerHTML = `<h1 class="page-h">${esc(title)}</h1><p class="page-sub">${esc(desc)}</p>
          ${kinds.length > 1 ? `<div class="seg dc-seg">${kinds.map(([k, l]) => `<button data-k="${k}">${esc(l)}</button>`).join("")}</div>` : ""}
          <div class="card dc-list"><div id="list">${skeleton(10)}</div></div>`;
        const load = async () => {
          root.querySelectorAll("[data-k]").forEach((b) => b.classList.toggle("on", b.dataset.k === kind));
          $("#list", root).innerHTML = skeleton(10);
          try {
            const list = await api(`/api/feed/${kind}`);
            if (!alive(root)) return;
            $("#list", root).innerHTML = list.length ? `<div class="rows">${list.map((c) => coinRow(c, kind === "live" ? { right: `<span class="num">${fmt.usd(c.mcap)}</span><span class="row-sub">${c.viewers > 0 ? fmt.num(c.viewers) + " watching" : ""}</span>` }
              // Price in the list; market cap is on the coin page a click away. Rows without a price keep market cap.
              : kind === "volume" ? { right: B.volRight(c) }
              : id === "trending" && c.price != null ? { right: `<span class="num">${fmt.price(c.price)}</span>${fmt.pct(c.change1h ?? c.change24h)}` } : {})).join("")}</div>` : `<div class="empty">Nothing here right now. Tokens show up here as they start trading.</div>`;
          } catch (e) { if (alive(root)) $("#list", root).innerHTML = `<div class="empty">${esc(e.message)} <button class="btn btn-ghost btn-sm" id="retry">Try again</button></div>`; $("#retry", root)?.addEventListener("click", load); }
        };
        root.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { kind = b.dataset.k; load(); }));
        load();
      },
    });
  }
  // Trending: terminal-style table of memecoins (launchpad coins only), one row per coin, window 5m/1h/6h/24h.
  // A row opens the coin on its launchpad (pump.fun, letsbonk, LaunchLab, StonkFun); other launchpads open our coin page.
  // B.trendTable is shared by the Trending page and the home page.
  const LP = {
    "pump.fun": { n: "pump.fun", logo: "pump", url: (m) => `https://pump.fun/coin/${m}` },
    "letsbonk.fun": { n: "letsbonk", logo: "bonk", url: (m) => `https://letsbonk.fun/token/${m}` },
    "raydium-launchlab": { n: "Raydium LaunchLab", logo: "raydium", url: (m) => `https://raydium.io/launchpad/token/?mint=${m}` },
    stonkfun: { n: "StonkFun", logo: "stonk", url: (m) => `https://stonkfun.xyz/token/${m}` },
    "met-dbc": { n: "Meteora", logo: "meteora", url: null },
    "jup-studio": { n: "Jupiter Studio", logo: "jup", url: null },
  };
  const lpOf = (k) => LP[k] || { n: String(k || "launchpad"), logo: null, url: null };
  const lpBadge = (lp) => lp.logo
    ? `<img class="tr-lp" src="/lp/${lp.logo}.png" alt="${esc(lp.n)}" title="${esc(lp.n)}" width="18" height="18">`
    : `<span class="tr-lp tr-lp-x" title="${esc(lp.n)}">${esc(lp.n[0].toUpperCase())}</span>`;
  const TR_CSS = `<style>
    .tr-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
    .tr-bar .seg{margin:0}
    .tr-tbl{padding:0;overflow:hidden}
    .tr-head,.tr-row{display:grid;grid-template-columns:minmax(260px,2.4fr) .8fr .7fr .8fr .8fr minmax(230px,1.5fr);gap:12px;align-items:center;padding:10px 16px}
    .tr-head{font-size:12px;color:var(--faint);border-bottom:1px solid var(--line)}
    .tr-sh{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;font:inherit;color:inherit;border-radius:4px}
    .tr-sh:hover,.tr-sh.on{color:var(--text)}
    .tr-sh:focus-visible{outline:2px solid var(--accent,#9945ff);outline-offset:2px}
    .tr-sortm{display:none;gap:6px;align-items:center;font-size:12px;color:var(--faint)}
    .tr-sortm .tr-sh{padding:4px 8px;box-shadow:0 0 0 1px var(--line2);border-radius:999px}
    .tr-row{border-bottom:1px solid var(--line);cursor:pointer;transition:background .15s}
    .tr-row:last-child{border-bottom:0}
    .tr-row:hover{background:var(--g1)}
    .tr-pair{display:flex;gap:12px;align-items:center;min-width:0}
    .tr-av{position:relative;flex:none}
    .tr-av .av{width:52px;height:52px;border-radius:8px}
    .tr-lp{position:absolute;right:-5px;bottom:-5px;width:18px;height:18px;border-radius:50%;border:2px solid var(--bg);background:#111;object-fit:cover;box-sizing:content-box}
    .tr-lp-x{display:grid;place-items:center;font:700 9px var(--mono);color:var(--muted);background:var(--g2)}
    .tr-name{display:flex;align-items:baseline;gap:6px;min-width:0}
    .tr-name b{font-size:15px;white-space:nowrap}
    .tr-name span{color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tr-line{display:flex;align-items:center;gap:9px;margin-top:5px;font-size:12.5px;color:var(--muted);flex-wrap:wrap}
    .tr-age{font-weight:600;color:var(--warn)}
    .tr-age.old{color:var(--muted)}
    .tr-line a{color:var(--muted);display:inline-flex;padding:2px}
    .tr-line a:hover{color:var(--text)}
    .tr-line .i{width:14px;height:14px}
    .tr-cell b{display:block;font-weight:600;font-size:14px}
    .tr-cell small{display:block;font-size:12px;margin-top:2px;color:var(--faint)}
    .tr-buy{color:var(--up)} .tr-sell{color:var(--down)}
    .tr-info{display:grid;grid-template-columns:repeat(3,auto);gap:5px 6px;justify-content:start}
    .tr-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font:500 11.5px var(--mono);box-shadow:0 0 0 1px var(--line2);color:var(--muted);white-space:nowrap}
    .tr-chip .i{width:11px;height:11px}
    .tr-chip.good{color:var(--up);box-shadow:0 0 0 1px color-mix(in srgb,var(--up) 45%,transparent)}
    .tr-chip.bad{color:var(--down);box-shadow:0 0 0 1px color-mix(in srgb,var(--down) 45%,transparent)}
    .tr-lbl{display:none}
    @media (max-width:900px){
      .tr-head{display:none}
      .tr-sortm{display:flex;flex-wrap:wrap}
      .tr-row{grid-template-columns:repeat(4,1fr);gap:10px 8px;padding:14px}
      .tr-pair,.tr-info{grid-column:1/-1}
      .tr-lbl{display:block;font-size:11px;color:var(--faint);margin-bottom:2px}
      .tr-cell b{font-size:13px}
      .tr-av .av{width:44px;height:44px}
    }
  </style>`;
  B.trendTable = (host, root, { limit = 0 } = {}) => {
    let w = B.store.get("trendW", "1h"), timer, last = [], sort = null; // sort: { k, dir } where dir -1 = highest first
    const SORTS = { mcap: "Market cap", liquidity: "Liquidity", vol: "Volume" };
    const sh = (k) => `<button type="button" class="tr-sh" data-sort="${k}">${SORTS[k]}<span class="tr-arrow"></span></button>`;
    host.innerHTML = `${TR_CSS}<div class="tr-bar"><div class="seg">${["5m", "1h", "6h", "24h"].map((k) => `<button data-w="${k}">${k.toUpperCase()}</button>`).join("")}</div><div class="tr-sortm"><span>Sort</span>${Object.keys(SORTS).map(sh).join("")}</div><span class="note tr-note"></span></div>
      <div class="card tr-tbl"><div class="tr-head"><span>Coin</span><span>${sh("mcap")}</span><span>${sh("liquidity")}</span><span>${sh("vol")}</span><span>Txns</span><span>Token info</span></div><div class="tr-list">${skeleton(limit || 10)}</div></div>`;
    const listEl = $(".tr-list", host), note = $(".tr-note", host);
    const n = (x) => (x == null ? "–" : fmt.num(x));
    const chip = (cls, ic, text, tip) => `<span class="tr-chip ${cls}" title="${esc(tip)}">${icon(ic)}${text}</span>`;
    const p = (x) => (x == null ? "–" : (x < 10 ? x.toFixed(1) : Math.round(x)) + "%");
    const row = (c) => {
      const lp = lpOf(c.launchpad), href = lp.url ? lp.url(c.mint) : `#/coin/${c.mint}`;
      const ageS = c.created ? (Date.now() - new Date(c.created)) / 1000 : Infinity;
      const ageTip = `Created ${fmt.ago(c.created)} ago${c.graduated ? `, migrated ${fmt.ago(c.graduated)} ago` : ", still on the curve"}`;
      const x = c.twitter ? `<a href="${esc(c.twitter)}" target="_blank" rel="noopener" title="X" data-stop>${icon("twitter")}</a>` : "";
      const web = c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener" title="Website" data-stop>${icon("globe")}</a>` : "";
      const tg = c.telegram ? `<a href="${esc(c.telegram)}" target="_blank" rel="noopener" title="Telegram" data-stop>${icon("send")}</a>` : "";
      const srch = `<a href="https://x.com/search?q=${encodeURIComponent(c.mint)}" target="_blank" rel="noopener" title="Search this coin on X" data-stop>${icon("search")}</a>`;
      const safe = c.mintOff === true && c.freezeOff === true;
      return `<div class="tr-row" role="link" tabindex="0" data-href="${esc(href)}" data-ext="${lp.url ? 1 : ""}" title="Open ${esc(c.symbol || c.name)} on ${lp.url ? esc(lp.n) : "edgekit"}">
        <div class="tr-pair"><div class="tr-av">${avatar(c)}${lpBadge(lp)}</div>
          <div style="min-width:0"><div class="tr-name"><b>${esc(c.symbol || "?")}</b><span>${esc(c.name || "")}</span></div>
            <div class="tr-line"><span class="tr-age ${ageS > 86400 ? "old" : ""}" title="${esc(ageTip)}">${esc(fmt.ago(c.created) || "–")}</span>${x}${web}${tg}${srch}</div></div></div>
        <div class="tr-cell"><span class="tr-lbl">Market cap</span><b>${fmt.usd(c.mcap)}</b><small>${fmt.pct(c.change)}</small></div>
        <div class="tr-cell"><span class="tr-lbl">Liquidity</span><b>${fmt.usd(c.liquidity)}</b></div>
        <div class="tr-cell"><span class="tr-lbl">Volume</span><b>${fmt.usd(c.vol)}</b><small><span class="tr-buy">${fmt.usd(c.buyVol)}</span> / <span class="tr-sell">${fmt.usd(c.sellVol)}</span></small></div>
        <div class="tr-cell"><span class="tr-lbl">Txns</span><b>${n(c.buys + c.sells)}</b><small><span class="tr-buy">${n(c.buys)}</span> / <span class="tr-sell">${n(c.sells)}</span></small></div>
        <div class="tr-info">
          ${chip(c.top10 == null ? "" : c.top10 > 30 ? "bad" : "good", "users", p(c.top10), "Top 10 holders own this share of supply")}
          ${chip(c.dev == null ? "" : c.dev > 5 ? "bad" : "good", "user-search", "Dev " + p(c.dev), "Share of supply the creator's wallet still holds")}
          ${chip("", "users", n(c.holders), "Holders")}
          ${chip(c.organic == null ? "" : c.organic >= 50 ? "good" : "bad", "activity", "Org " + (c.organic == null ? "–" : Math.round(c.organic)), "Organic score (0-100): how much of the trading looks like real people, not bots")}
          ${chip(c.devMints > 20 ? "bad" : "", "rocket", n(c.devMints) + (c.devMigrations != null ? ` · ${n(c.devMigrations)}` : ""), "Coins this dev has launched · how many of them migrated")}
          ${chip(safe ? "good" : "bad", safe ? "shield-check" : "shield-off", safe ? "Safe" : "Mint on", safe ? "Mint and freeze authority are revoked" : "The creator can still mint more or freeze wallets")}
        </div></div>`;
    };
    // Trending order until a column is picked; a click sorts highest first, the next click lowest first. Missing values go last.
    const paint = () => {
      const list = sort ? [...last].sort((a, b) => (a[sort.k] == null) - (b[sort.k] == null) || sort.dir * ((a[sort.k] ?? 0) - (b[sort.k] ?? 0))) : last;
      listEl.innerHTML = list.length ? list.map(row).join("") : `<div class="empty">No memecoins trending in this window yet. Try a longer one.</div>`;
      host.querySelectorAll("[data-sort]").forEach((b) => {
        const on = sort?.k === b.dataset.sort;
        b.classList.toggle("on", on);
        b.querySelector(".tr-arrow").textContent = on ? (sort.dir < 0 ? "↓" : "↑") : "";
        b.setAttribute("aria-label", `Sort by ${SORTS[b.dataset.sort]}${on ? (sort.dir < 0 ? ", highest first" : ", lowest first") : ""}`);
      });
    };
    host.querySelectorAll("[data-sort]").forEach((b) => (b.onclick = () => { const k = b.dataset.sort; sort = sort?.k === k ? { k, dir: -sort.dir } : { k, dir: -1 }; paint(); }));
    const load = async (quiet) => {
      host.querySelectorAll("[data-w]").forEach((b) => b.classList.toggle("on", b.dataset.w === w));
      if (!quiet) listEl.innerHTML = skeleton(limit || 10);
      try {
        let list = await api(`/api/trending?w=${w}`);
        if (!alive(root)) return;
        if (limit) list = list.slice(0, limit);
        last = list; paint();
        note.textContent = limit ? "Updates every 30 seconds" : `${list.length} coins · updates every 30 seconds`;
      } catch (e) { if (alive(root) && !quiet) { listEl.innerHTML = `<div class="empty">${esc(e.message)} <button class="btn btn-ghost btn-sm tr-retry">Try again</button></div>`; $(".tr-retry", host).onclick = () => load(); } }
      clearTimeout(timer); timer = setTimeout(() => alive(root) && load(true), 30_000);
    };
    const open = (e) => {
      const r = e.target.closest(".tr-row");
      if (!r || e.target.closest("[data-stop]")) return;
      if (r.dataset.ext) window.open(r.dataset.href, "_blank", "noopener"); else location.hash = r.dataset.href;
    };
    listEl.addEventListener("click", open);
    listEl.addEventListener("keydown", (e) => { if (e.key === "Enter") open(e); });
    host.querySelectorAll("[data-w]").forEach((b) => (b.onclick = () => { w = b.dataset.w; B.store.set("trendW", w); load(); }));
    load();
  };
  B.tool({
    id: "trending", group: "Discover", title: "Trending", icon: "flame", order: 10,
    desc: "Memecoins moving right now: new launches and older coins catching volume.",
    render(root) {
      root.innerHTML = `<h1 class="page-h">Trending</h1>
        <p class="page-sub">Memecoins with the most action right now, from pump.fun, StonkFun, Raydium LaunchLab, Meteora and other launchpads. Tap a coin to open it on its launchpad.</p><div id="trHost"></div>`;
      B.trendTable($("#trHost", root), root);
    },
  });
  feedPage({ id: "new", title: "New coins", desc: "The newest Solana tokens with a pool.", icon: "sparkles", order: 20, kinds: [["new", "New"]] });
  feedPage({ id: "live", title: "Live on pump.fun", desc: "Coins streaming on pump.fun right now.", icon: "radio", order: 30, kinds: [["live", "Live"]] });

  // Coin page: #/coin/<mint>. Trade box comes from trade.js (B.swapBox) when present.
  B.tool({
    id: "coin", group: "Discover", title: "Coin", icon: "coins", hidden: true,
    async render(root, mint) {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint || "")) { root.innerHTML = `<h1 class="page-h">Find a coin</h1><p class="page-sub">Search by name, ticker or address.</p><button class="btn" id="s">${icon("search")}Search</button>`; $("#s", root).onclick = B.openPalette; return; }
      root.innerHTML = `<div class="grid2 dc-grid"><div id="info"><div class="skel" style="height:52px;width:60%;margin-bottom:18px"></div>${skeleton(3)}</div><div id="trade"></div></div>`;
      if (B.swapBox) B.swapBox($("#trade", root), { mint });
      let c;
      try { c = await api(`/api/coin/${mint}`); } catch (e) { if (alive(root)) $("#info", root).innerHTML = `<div class="notice err">${icon("circle-alert")}<div>${esc(e.message)}</div></div>`; return; }
      if (!alive(root)) return;
      document.title = `${c.symbol || c.name} · edgekit`;
      const stat = (l, v) => `<div><span class="label">${l}</span><span class="num">${v}</span></div>`;
      // Only stats we have: no dashes, no $0 or 0 holders. Price moves can be zero and still say something.
      const stats = [["Market cap", c.mcap, fmt.usd], ["Price", c.price, fmt.price], ["Liquidity", c.liquidity, fmt.usd], ["Holders", c.holders, fmt.num], ["1h", c.change1h, fmt.pct, 1], ["24h", c.change24h, fmt.pct, 1], ["24h volume", c.vol24h, fmt.usd]]
        .filter(([, v, , move]) => v != null && (move || v > 0)).map(([l, v, f]) => stat(l, f(v)))
        .concat(c.graduated != null ? stat("Status", c.graduated ? "Graduated" : "On the curve") : []).join("");
      const desc = c.description ? String(c.description) : "";
      // Other sites stay quiet text links; the buttons are things to do here.
      const ext = (href, label) => href && /^https?:\/\//.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}${icon("external-link")}</a>` : "";
      $("#info", root).innerHTML = `
        <div class="coin-head">${avatar(c)}<div><h1 title="${esc(c.name || "")}">${esc(c.name)} <span class="muted dc-sym">${esc(c.symbol || "")}</span></h1>${copyBtn(mint)}</div></div>
        ${stats ? `<div class="stats">${stats}</div>` : ""}
        ${desc ? `<p class="muted dc-desc">${esc(desc.slice(0, 400))}${desc.length > 400 ? "…" : ""}</p>` : ""}
        <div class="links"><a class="btn btn-ghost btn-sm" href="#/check/${mint}">${icon("shield-check")}Check token</a><a class="btn btn-ghost btn-sm" href="#/basket/${mint}">${icon("shopping-basket")}Add to basket</a>${B.cfg.otc === false ? "" : `<a class="btn btn-ghost btn-sm" href="#/otc/${mint}">${icon("lock")}OTC offers</a>`}</div>
        <div class="dc-ext">${c.pump ? ext(`https://pump.fun/coin/${mint}`, "pump.fun") : ""}${ext(`https://dexscreener.com/solana/${mint}`, "Dexscreener")}${ext(c.twitter, "X")}${ext(c.website, "Website")}${ext(c.telegram, "Telegram")}</div>`;
    },
  });
})();
