// LARP check: what a tech coin promised vs what we could find (server: src/larp.js). Read-only.
(() => {
  const { $, esc, icon, fmt } = B;
  const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const CSS = `<style id="larp-css">
    .lp-form{display:flex;gap:8px;padding:10px}.lp-form .input{flex:1;min-width:0}
    .lp-head{display:flex;align-items:center;gap:12px}.lp-head .av{width:44px;height:44px;border-radius:12px}.lp-head b{font-size:17px}
    .lp-v{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 14px;border-radius:10px;font:700 14px/1 var(--sans);letter-spacing:.04em;margin:14px 0 8px}
    .lp-v.ok{background:color-mix(in srgb,var(--green) 16%,transparent);color:var(--green)}
    .lp-v.mid{background:color-mix(in srgb,#f5b942 16%,transparent);color:#f5b942}
    .lp-v.bad{background:color-mix(in srgb,var(--red) 16%,transparent);color:var(--red)}
    .lp-v.na{background:var(--g2);color:var(--soft)}
    .lp-one{font-size:17px;line-height:1.5;font-weight:550;margin:0}
    .lp-claims{display:grid;gap:8px;margin-top:10px}
    .lp-c{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;padding:12px;border-radius:12px;background:var(--g1);box-shadow:inset 0 0 0 1px var(--line)}
    .lp-c b{font-weight:600;font-size:14.5px;line-height:1.4}.lp-c p{grid-column:2;margin:0;color:var(--soft);font-size:13.5px;line-height:1.5}
    .lp-s{grid-row:span 2;align-self:start;font:600 11.5px/1 var(--sans);padding:6px 8px;border-radius:7px;white-space:nowrap;text-transform:uppercase;letter-spacing:.03em}
    .lp-s.proven{color:var(--green);background:color-mix(in srgb,var(--green) 14%,transparent)}
    .lp-s.partly{color:#f5b942;background:color-mix(in srgb,#f5b942 14%,transparent)}
    .lp-s.contradicted{color:var(--red);background:color-mix(in srgb,var(--red) 14%,transparent)}
    .lp-s.nf{color:var(--soft);background:var(--g2)}
    .lp-src{font-size:11.5px;color:var(--faint);grid-column:2}
    .lp-two{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}
    .lp-list li{margin:5px 0;font-size:14px;line-height:1.45}
    .lp-ev{display:grid;gap:10px;margin-top:8px}
    .lp-row{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13.5px;color:var(--soft)}.lp-row b{color:var(--text);font-weight:600}
    .lp-steps{display:grid;gap:8px;margin:4px 0 2px}.lp-steps div{display:flex;align-items:center;gap:8px;color:var(--faint);font-size:14px;transition:color .3s}.lp-steps div.on{color:var(--text)}
    @media (max-width:700px){.lp-two{grid-template-columns:1fr}}
  </style>`;
  const TONE = { REAL: "ok", "LIKELY REAL": "ok", "PARTLY REAL": "mid", "LIKELY LARP": "bad", LARP: "bad" };
  const STEPS = ["Reading the promises: description, tweet, site", "Auditing GitHub: repos, commits, code", "Checking on-chain programs", "Testing the site and its code", "Matching promises to proof"];
  const ago = (d) => (d ? `${fmt.ago(d)} ago` : "?");
  const when = (n) => (n == null ? "" : n > 0 ? `${n} day${n === 1 ? "" : "s"} after the coin` : n < 0 ? `${-n} day${n === -1 ? "" : "s"} before the coin` : "the day the coin launched");

  B.tool({
    id: "larp", group: "Token", title: "LARP check", desc: "Is a tech coin's tech real? Promises vs proof", icon: "scan-search", order: 1,
    render(root, arg) {
      if (!document.getElementById("larp-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `
        <h1 class="page-h">LARP check</h1>
        <p class="page-sub">Paste a tech coin. We read what the dev promised, audit their GitHub, programs and site, and match each promise to what's really there.</p>
        <div class="tool-narrow"><form class="lp-form card"><input class="input" id="lpQ" placeholder="Coin address (CA)" autocomplete="off" spellcheck="false" aria-label="Coin address"><button class="btn" type="submit">${icon("scan-search")}Check</button></form><div id="lpOut"></div></div>`;
      const out = $("#lpOut", root), input = $("#lpQ", root);
      $(".lp-form", root).onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (MINT.test(v)) run(v); else out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>Paste a coin's contract address (CA).</div></div>`; };
      if (MINT.test(arg || "")) { input.value = arg; run(arg); }

      async function run(mint) {
        history.replaceState(null, "", `#/larp/${mint}`);
        out.innerHTML = `<div class="card" style="margin-top:12px"><div class="lp-steps">${STEPS.map((s, i) => `<div data-i="${i}">${icon("circle")}${esc(s)}</div>`).join("")}</div></div>`;
        let i = 0; const tick = setInterval(() => { const el = out.querySelector(`[data-i="${i}"]`); if (!el) return clearInterval(tick); el.classList.add("on"); el.innerHTML = `${icon("check")}${esc(STEPS[i])}`; i = Math.min(i + 1, STEPS.length - 1); }, 2200);
        let r;
        try { r = await B.api(`/api/larp?mint=${mint}`); }
        catch (e) { clearInterval(tick); if (B.alive(root)) out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>${esc(e.message)}</div></div>`; return; }
        clearInterval(tick);
        if (B.alive(root)) out.innerHTML = view(r);
      }
    },
  });

  function view(r) {
    const claims = (r.claims || []).map((c) => `<div class="lp-c"><span class="lp-s ${c.status === "not found" ? "nf" : esc(c.status)}">${esc(c.status)}</span><b>${esc(c.claim)}</b><p>${esc(c.evidence)}</p>${c.source ? `<span class="lp-src">Promised in: ${esc(c.source)}</span>` : ""}</div>`).join("");
    const repos = (r.repos || []).map((g) => g.error
      ? `<div><a href="${esc(g.url)}" target="_blank" rel="noopener nofollow">${esc(g.url.replace("https://github.com/", ""))}</a> <span class="muted">· ${esc(g.error)}</span></div>`
      : `<div><a href="${esc(g.url)}" target="_blank" rel="noopener nofollow"><b>${esc(g.name)}</b></a>${g.fork ? ` <span class="muted">(fork of ${esc(g.parent || "another repo")})</span>` : ""}
          <div class="lp-row" style="margin-top:4px"><span>Made <b>${esc(when(g.createdVsLaunch) || ago(g.created))}</b></span><span><b>${esc(g.commits)}</b> commits${g.commitSpanHours ? ` over ${g.commitSpanHours < 48 ? `${g.commitSpanHours}h` : `${Math.round(g.commitSpanHours / 24)} days`}` : ""}</span><span><b>${g.authors?.length || 0}</b> author${g.authors?.length === 1 ? "" : "s"}</span><span><b>${g.codeFiles}</b> code files</span><span><b>${g.tests}</b> tests</span><span>${esc(g.language || "")}</span><span>★ ${g.stars}</span></div></div>`).join("");
    const progs = (r.programs || []).map((p) => `<div><a href="https://solscan.io/account/${esc(p.id)}" target="_blank" rel="noopener nofollow"><b>${esc(p.name || fmt.short(p.id))}</b></a>
        <div class="lp-row" style="margin-top:4px"><span>${p.frozen ? "<b>Can't be changed</b>" : p.upgradeAuthority ? `Upgradable by <b>${esc(fmt.short(p.upgradeAuthority))}</b>` : esc(p.loader === "upgradeable" ? "Upgradeable" : "Program")}</span><span><b>${p.recentTxs ?? "?"}</b>${p.recentTxs >= 50 ? "+" : ""} recent txs</span><span>Last used <b>${esc(ago(p.lastUsed))}</b></span></div></div>`).join("");
    const site = r.site ? `<div><a href="${esc(r.site.url)}" target="_blank" rel="noopener nofollow"><b>${esc(r.site.title || r.site.url)}</b></a>
        <div class="lp-row" style="margin-top:4px"><span>${r.site.ok ? "Loads" : `<b>Didn't load</b> (${esc(r.site.status)})`}</span>${r.domain?.ageDays != null ? `<span>Domain <b>${r.domain.ageDays} day${r.domain.ageDays === 1 ? "" : "s"}</b> old</span>` : ""}${(r.site.signs || []).map((s) => `<span>${esc(s)}</span>`).join("")}${r.site.pages?.length ? `<span>${r.site.pages.length} more page${r.site.pages.length === 1 ? "" : "s"} read</span>` : ""}</div></div>` : "";
    const tone = TONE[r.verdict] || "na";
    return `
      <div class="card" style="margin-top:12px">
        <div class="lp-head">${B.avatar(r)}<div><b>${esc(r.name || fmt.short(r.mint))}</b> <span class="muted">${r.symbol ? "$" + esc(r.symbol) : ""}</span><div class="muted" style="font-size:13px">${r.launched ? `Launched ${esc(fmt.ago(r.launched))} ago` : ""}${r.mcap ? ` · ${fmt.usd(r.mcap)} mcap` : ""}</div></div></div>
        ${r.verdict ? `<div class="lp-v ${tone}">${icon(tone === "ok" ? "badge-check" : tone === "bad" ? "triangle-alert" : tone === "mid" ? "contrast" : "circle-help")}${esc(r.verdict)}</div><p class="lp-one">${esc(r.oneLine)}</p>` : `<p class="lp-one" style="margin-top:12px">The verdict couldn't be written right now. The evidence is below.</p>`}
        ${claims ? `<span class="label" style="display:block;margin-top:18px">Promises vs proof</span><div class="lp-claims">${claims}</div>` : ""}
      </div>
      ${r.good?.length || r.concerns?.length ? `<div class="lp-two">
        <div class="card"><span class="label">Real-tech signs</span><ul class="lp-list">${(r.good || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>None found</li>"}</ul></div>
        <div class="card"><span class="label">Warning signs</span><ul class="lp-list">${(r.concerns || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>None found</li>"}</ul></div></div>` : ""}
      <div class="card" style="margin-top:12px"><span class="label">What we audited</span><div class="lp-ev">
        ${repos ? `<div><span class="muted" style="font-size:12.5px">${icon("github")} GitHub</span>${repos}</div>` : `<div class="muted">${icon("github")} No GitHub repo linked.</div>`}
        ${progs ? `<div><span class="muted" style="font-size:12.5px">${icon("cpu")} On-chain programs</span>${progs}</div>` : `<div class="muted">${icon("cpu")} No on-chain program found in its site, code or posts.</div>`}
        ${site ? `<div><span class="muted" style="font-size:12.5px">${icon("globe")} Website</span>${site}</div>` : `<div class="muted">${icon("globe")} No website.</div>`}
        ${r.tweet?.text ? `<div><span class="muted" style="font-size:12.5px">${icon("twitter")} The tweet it links to</span><div style="font-size:14px;line-height:1.55;margin-top:4px;overflow-wrap:anywhere">${esc(r.tweet.text)}</div></div>` : ""}
      </div>${r.githubLimited ? `<p class="note" style="margin-top:10px">GitHub's rate limit stopped part of the repo audit. Try again in a few minutes.</p>` : ""}</div>
      <div class="lo-links" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"><a class="btn btn-ghost btn-sm" href="#/check/${esc(r.mint)}">${icon("shield-check")}Token check</a><a class="btn btn-ghost btn-sm" href="#/lore/${esc(r.mint)}">${icon("scroll-text")}Lore</a>${B.copyBtn(`${location.origin}/#/larp/${r.mint}`, "Copy link")}</div>
      <p class="note" style="margin-top:12px">AI matches the promises to the evidence our tools collected; "not found" means we couldn't see it, not that it's fake. Not financial advice: run Token check before you buy.</p>`;
  }
})();
