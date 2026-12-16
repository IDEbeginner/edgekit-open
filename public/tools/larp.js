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
    .lp-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
    .lp-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:9px;font-size:13px;background:var(--g1);box-shadow:inset 0 0 0 1px var(--line);color:var(--soft)}.lp-chip b{color:var(--text);font-weight:650}
    .lp-score{display:flex;align-items:center;gap:16px}
    .lp-ring{--p:0;flex:none;width:76px;height:76px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),var(--g2) 0);position:relative}
    .lp-ring::after{content:"";position:absolute;inset:7px;border-radius:50%;background:var(--bg)}
    .lp-ring b{position:relative;z-index:1;font:700 22px/1 var(--sans);letter-spacing:-.02em}
    .lp-parts{display:grid;gap:4px;margin-top:12px}.lp-parts div{display:flex;gap:10px;font-size:13.5px;line-height:1.4}.lp-parts span{flex:none;width:34px;text-align:right;font-weight:650;font-variant-numeric:tabular-nums}
    .lp-sig{display:grid;gap:6px;margin-top:8px}.lp-sig div{display:flex;gap:8px;align-items:flex-start;font-size:14px;line-height:1.45}.lp-sig svg{flex:none;width:16px;height:16px;margin-top:2px}
    .pos,.lp-chip b.pos{color:var(--green)}.neg,.lp-chip b.neg{color:var(--red)}.unk{color:var(--faint)}
    .lp-probe{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;font-size:13.5px;margin-top:6px}.lp-probe code{font-size:12.5px;background:var(--g1);padding:2px 6px;border-radius:6px}
    @media (max-width:700px){.lp-two{grid-template-columns:1fr}}
  </style>`;
  const TONE = { REAL: "ok", "LIKELY REAL": "ok", "PARTLY REAL": "mid", "LIKELY LARP": "bad", LARP: "bad" };
  const STEPS = ["Reading the promises: description, tweet, site", "Auditing GitHub: repos, commits, code", "Checking on-chain programs and who uses them", "Calling the site's live API", "Checking the coin is theirs", "Matching promises to proof"];
  const ago = (d) => (d ? `${fmt.ago(d)} ago` : "?");
  const when = (n) => (n == null ? "" : n > 0 ? `${n} day${n === 1 ? "" : "s"} after the coin` : n < 0 ? `${-n} day${n === -1 ? "" : "s"} before the coin` : "the day the coin launched");

  B.tool({
    id: "larp", group: "Token", title: "LARP check", desc: "Is a tech coin's tech real? Promises vs proof", icon: "scan-search", order: 1,
    render(root, arg) {
      if (!document.getElementById("larp-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `
        <h1 class="page-h">LARP check</h1>
        <p class="page-sub">Paste a tech coin, or a project's GitHub, site or X post. We read what was promised, audit the code, the on-chain programs and the live site, call its API, and match every promise to what's really there.</p>
        <div class="tool-narrow"><form class="lp-form card"><input class="input" id="lpQ" placeholder="CA, or a GitHub, website or X link" autocomplete="off" spellcheck="false" aria-label="Coin address or project link"><button class="btn" type="submit">${icon("scan-search")}Check</button></form><div id="lpOut"></div></div>`;
      const out = $("#lpOut", root), input = $("#lpQ", root);
      $(".lp-form", root).onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (v) run(v); };
      if (arg && (MINT.test(arg) || /\./.test(arg))) { input.value = arg; run(arg); }

      async function run(q) {
        history.replaceState(null, "", `#/larp/${MINT.test(q) ? q : encodeURIComponent(q)}`);
        out.innerHTML = `<div class="card" style="margin-top:12px"><div class="lp-steps">${STEPS.map((s, i) => `<div data-i="${i}">${icon("circle")}${esc(s)}</div>`).join("")}</div></div>`;
        let i = 0; const tick = setInterval(() => { const el = out.querySelector(`[data-i="${i}"]`); if (!el) return clearInterval(tick); el.classList.add("on"); el.innerHTML = `${icon("check")}${esc(STEPS[i])}`; i = Math.min(i + 1, STEPS.length - 1); }, 2200);
        let r;
        try { r = await B.api(`/api/larp?q=${encodeURIComponent(q)}`); }
        catch (e) { clearInterval(tick); if (B.alive(root)) out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>${esc(e.message)}</div></div>`; return; }
        clearInterval(tick);
        if (B.alive(root)) out.innerHTML = view(r);
      }
    },
  });

  const LABEL_TONE = { OFFICIAL: "pos", "LIKELY OFFICIAL": "pos", "LIKELY UNOFFICIAL": "neg", UNCONFIRMED: "unk", FAIR: "pos", NEUTRAL: "unk", SKETCHY: "neg" };
  const sigList = (list) => `<div class="lp-sig">${list.map((x) => `<div><span class="${x.ok === true ? "pos" : x.ok === false ? "neg" : "unk"}">${icon(x.ok === true ? "check" : x.ok === false ? "x" : "circle-help")}</span><span>${esc(x.text)}</span></div>`).join("")}</div>`;
  const scoreColor = (n) => (n >= 45 ? "var(--green)" : n >= 20 ? "#f5b942" : "var(--red)");
  function view(r) {
    const claims = (r.claims || []).map((c) => `<div class="lp-c"><span class="lp-s ${c.status === "not found" ? "nf" : esc(c.status)}">${esc(c.status)}</span><b>${esc(c.claim)}</b><p>${esc(c.evidence)}</p>${c.source ? `<span class="lp-src">Promised in: ${esc(c.source)}</span>` : ""}</div>`).join("");
    const repos = (r.repos || []).map((g) => g.error
      ? `<div><a href="${esc(g.url)}" target="_blank" rel="noopener nofollow">${esc(g.url.replace("https://github.com/", ""))}</a> <span class="muted">· ${esc(g.error)}</span></div>`
      : `<div><a href="${esc(g.url)}" target="_blank" rel="noopener nofollow"><b>${esc(g.name)}</b></a>${g.fork ? ` <span class="muted">(fork of ${esc(g.parent || "another repo")})</span>` : ""}${g.via === "mirror" ? ` <span class="muted" title="GitHub was busy, so this came from the ungh.cc mirror">(from a mirror, may lag)</span>` : ""}
          <div class="lp-row" style="margin-top:4px"><span>Made <b>${esc(when(g.createdVsLaunch) || ago(g.created))}</b></span><span><b>${esc(g.commits)}</b> commits${g.commitSpanHours ? ` over ${g.commitSpanHours < 48 ? `${g.commitSpanHours}h` : `${Math.round(g.commitSpanHours / 24)} days`}` : ""}</span><span><b>${g.authors?.length || 0}</b> author${g.authors?.length === 1 ? "" : "s"}</span><span><b>${g.codeFiles}</b> code files</span><span><b>${g.tests}</b> tests</span><span>${esc(g.language || "")}</span><span>★ ${g.stars}</span>${g.commitsSinceLaunch != null ? `<span><b>${g.commitsSinceLaunch}</b> commits since launch</span>` : ""}</div>${r.origin && r.repos.find((x) => !x.error) === g ? `<div class="lp-row" style="margin-top:4px"><span>First commit: <b>${r.origin.files}</b> files, ${r.origin.additions.toLocaleString("en-US")} lines${r.origin.shareOfRepo != null ? ` (${r.origin.shareOfRepo}% of the repo)` : ""}</span></div>` : ""}</div>`).join("");
    const progs = (r.programs || []).map((p) => `<div><a href="https://solscan.io/account/${esc(p.id)}" target="_blank" rel="noopener nofollow"><b>${esc(p.name || fmt.short(p.id))}</b></a>
        <div class="lp-row" style="margin-top:4px"><span>${p.frozen ? "<b>Can't be changed</b>" : p.upgradeAuthority ? `Upgradable by <b>${esc(fmt.short(p.upgradeAuthority))}</b>` : esc(p.loader === "upgradeable" ? "Upgradeable" : "Program")}</span><span><b>${p.recentTxs ?? "?"}</b>${p.recentTxs >= 50 ? "+" : ""} recent txs</span><span>Last used <b>${esc(ago(p.lastUsed))}</b></span>${p.users?.sampled ? `<span><b>${p.users.wallets}</b> different wallet${p.users.wallets === 1 ? "" : "s"} in the last ${p.users.sampled} txs${p.users.devPaid ? ` (${p.users.devPaid} by the coin's dev)` : ""}</span>` : ""}</div></div>`).join("");
    const site = r.site ? `<div><a href="${esc(r.site.url)}" target="_blank" rel="noopener nofollow"><b>${esc(r.site.title || r.site.url)}</b></a>
        <div class="lp-row" style="margin-top:4px"><span>${r.site.ok ? "Loads" : `<b>Didn't load</b> (${esc(r.site.status)})`}</span>${r.domain?.ageDays != null ? `<span>Domain <b>${r.domain.ageDays} day${r.domain.ageDays === 1 ? "" : "s"}</b> old</span>` : ""}${(r.site.signs || []).map((s) => `<span>${esc(s)}</span>`).join("")}${r.site.pages?.length ? `<span>${r.site.pages.length} more page${r.site.pages.length === 1 ? "" : "s"} read</span>` : ""}</div></div>` : "";
    const probes = (r.probes || []).map((p) => `<div class="lp-probe"><code>${esc(p.path)}</code><span class="${p.status === 200 ? "pos" : "neg"}">${p.status ? `${p.status}${p.status === 200 ? " OK" : ""}` : "no answer"}</span>${p.status ? `<span class="muted">${p.ms} ms</span>` : ""}${p.json && p.keys ? `<span class="muted">data: ${esc(p.keys.slice(0, 5).join(", "))}</span>` : ""}${p.newest ? `<span>newest data <b>${esc(ago(p.newest))}</b></span>` : ""}</div>`).join("");
    const tone = TONE[r.verdict] || "na";
    const pr = r.proof, own = r.ownership, fair = r.fairness;
    return `
      <div class="card" style="margin-top:12px">
        <div class="lp-head">${B.avatar(r)}<div><b>${esc(r.name || (r.mint ? fmt.short(r.mint) : r.link))}</b> <span class="muted">${r.symbol ? "$" + esc(r.symbol) : ""}</span><div class="muted" style="font-size:13px">${r.launched ? `Launched ${esc(fmt.ago(r.launched))} ago` : ""}${r.mcap ? ` · ${fmt.usd(r.mcap)} mcap` : ""}</div></div></div>
        ${r.verdict ? `<div class="lp-v ${tone}">${icon(tone === "ok" ? "badge-check" : tone === "bad" ? "triangle-alert" : tone === "mid" ? "contrast" : "circle-help")}${esc(r.verdict)}</div><p class="lp-one">${esc(r.oneLine)}</p>` : `<p class="lp-one" style="margin-top:12px">The verdict couldn't be written right now. The evidence is below.</p>`}
        <div class="lp-chips">${pr ? `<span class="lp-chip">Proof score <b>${pr.score}/100</b></span>` : ""}${own && own.label !== "NO COIN" ? `<span class="lp-chip">Coin <b class="${LABEL_TONE[own.label]}">${esc(own.label.toLowerCase())}</b></span>` : ""}${fair ? `<span class="lp-chip">Holders <b class="${LABEL_TONE[fair.label]}">${esc(fair.label.toLowerCase())}</b></span>` : ""}${r.link ? `<span class="lp-chip">Project link, no coin</span>` : ""}</div>
        ${claims ? `<span class="label" style="display:block;margin-top:18px">Promises vs proof</span><div class="lp-claims">${claims}</div>` : ""}
      </div>
      ${pr ? `<div class="card" style="margin-top:12px"><div class="lp-score"><div class="lp-ring" style="--p:${pr.score};--c:${scoreColor(pr.score)}"><b>${pr.score}</b></div><div><span class="label">Proof score</span><div style="font-size:17px;font-weight:650;margin-top:2px">${esc(pr.label || "")}</div><div class="muted" style="font-size:13px">Worked out from the evidence, not by AI. Every point is listed.</div></div></div>
        <div class="lp-parts">${pr.parts.map((p) => `<div><span class="${p.n > 0 ? "pos" : "neg"}">${p.n > 0 ? "+" : ""}${p.n}</span>${esc(p.text)}</div>`).join("") || '<div class="muted">Nothing we could prove.</div>'}</div></div>` : ""}
      ${(own && own.label !== "NO COIN") || fair ? `<div class="lp-two">
        ${own && own.label !== "NO COIN" ? `<div class="card"><span class="label">Is the coin theirs?</span><div style="font-weight:650;margin-top:4px" class="${LABEL_TONE[own.label]}">${esc(own.label.charAt(0) + own.label.slice(1).toLowerCase())}</div>${sigList(own.signals)}</div>` : ""}
        ${fair ? `<div class="card"><span class="label">Is the coin fair?</span><div style="font-weight:650;margin-top:4px" class="${LABEL_TONE[fair.label]}">${esc(fair.label.charAt(0) + fair.label.slice(1).toLowerCase())}</div>${sigList(fair.notes)}</div>` : ""}</div>` : ""}
      ${r.good?.length || r.concerns?.length ? `<div class="lp-two">
        <div class="card"><span class="label">Real-tech signs</span><ul class="lp-list">${(r.good || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>None found</li>"}</ul></div>
        <div class="card"><span class="label">Warning signs</span><ul class="lp-list">${(r.concerns || []).map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>None found</li>"}</ul></div></div>` : ""}
      <div class="card" style="margin-top:12px"><span class="label">What we audited</span><div class="lp-ev">
        ${repos ? `<div><span class="muted" style="font-size:12.5px">${icon("github")} GitHub</span>${repos}</div>` : `<div class="muted">${icon("github")} No GitHub repo linked.</div>`}
        ${progs ? `<div><span class="muted" style="font-size:12.5px">${icon("cpu")} On-chain programs</span>${progs}</div>` : `<div class="muted">${icon("cpu")} No on-chain program found in its site, code or posts.</div>`}
        ${r.onChain ? `<div>${icon("database")} Data on Solana: its site reads <b>${r.onChain.found}</b> transaction${r.onChain.found === 1 ? "" : "s"} of stored data; <b>${r.onChain.confirmed} of ${r.onChain.checked}</b> checked are confirmed on chain.</div>` : ""}
        ${site ? `<div><span class="muted" style="font-size:12.5px">${icon("globe")} Website</span>${site}</div>` : `<div class="muted">${icon("globe")} No website.</div>`}
        ${probes ? `<div><span class="muted" style="font-size:12.5px">${icon("activity")} Live API test: we called the endpoints its site uses</span>${probes}</div>` : r.site?.ok ? `<div class="muted">${icon("activity")} No API endpoints found in the site's code to test.</div>` : ""}
        ${r.tweet?.text ? `<div><span class="muted" style="font-size:12.5px">${icon("twitter")} The tweet it links to</span><div style="font-size:14px;line-height:1.55;margin-top:4px;overflow-wrap:anywhere">${esc(r.tweet.text)}</div></div>` : ""}
      </div>${r.githubLimited ? `<p class="note" style="margin-top:10px">GitHub's rate limit stopped part of the repo audit. Try again in a few minutes.</p>` : ""}</div>
      <div class="lo-links" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">${r.mint ? `<a class="btn btn-ghost btn-sm" href="#/check/${esc(r.mint)}">${icon("shield-check")}Token check</a><a class="btn btn-ghost btn-sm" href="#/lore/${esc(r.mint)}">${icon("scroll-text")}Lore</a>` : ""}${B.copyBtn(`${location.origin}/#/larp/${r.mint || encodeURIComponent(r.link)}`, "Copy link")}</div>
      <p class="note" style="margin-top:12px">AI matches the promises to the evidence our tools collected; "not found" means we couldn't see it, not that it's fake. Not financial advice: run Token check before you buy.</p>`;
  }
})();
