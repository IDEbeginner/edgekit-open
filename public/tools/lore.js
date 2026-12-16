// Lore check: the real story behind a coin, from its own description, the tweet it links to and its website
// (server: src/lore.js). Read-only; the AI only retells those facts and lists what it couldn't find.
(() => {
  const { $, esc, icon, fmt } = B;
  const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const CSS = `<style id="lore-css">
    .lo-form{display:flex;gap:8px;padding:10px}.lo-form .input{flex:1;min-width:0}
    .lo-coin{display:flex;align-items:center;gap:12px;margin-bottom:12px}.lo-coin .av{width:44px;height:44px;border-radius:12px}
    .lo-coin b{font-size:17px}.lo-coin .muted{font-size:13px}
    .lo-one{font-size:19px;line-height:1.4;font-weight:600;letter-spacing:-.015em;margin:2px 0 10px}
    .lo-story{font-size:15px;line-height:1.7;color:var(--text);white-space:pre-wrap}
    .lo-src{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:999px;font-size:12px;color:var(--soft);box-shadow:inset 0 0 0 1px var(--line2);margin-bottom:12px}
    .lo-tweet{border-left:3px solid var(--brand);padding:10px 14px;border-radius:0 10px 10px 0;background:var(--g1);font-size:14.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
    .lo-tweet .muted{display:block;margin-top:6px;font-size:12.5px}
    .lo-miss li{margin:4px 0;color:var(--soft);font-size:14px}
    .lo-links{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
    .lo-sk{height:14px;margin:10px 0;border-radius:6px}
  </style>`;
  const ORIGIN = { tweet: "From the tweet it links to", website: "From its website", description: "From its own description", unknown: "Origin not found" };
  const LINK = { tweet: ["twitter", "The tweet"], x: ["twitter", "X account"], "x-community": ["users", "X community"], telegram: ["send", "Telegram"], website: ["globe", "Website"] };

  B.tool({
    id: "lore", group: "Token", title: "Lore check", desc: "The real story behind a coin, from its tweet, site and description", icon: "scroll-text", order: 2,
    render(root, arg) {
      if (!document.getElementById("lore-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `
        <h1 class="page-h">Lore check</h1>
        <p class="page-sub">Paste a coin to see where it comes from: the tweet it was launched on, what its site and description say, and what's missing. Built only from those sources, never made up.</p>
        <div class="tool-narrow"><form class="lo-form card"><input class="input" id="loQ" placeholder="Coin address (CA)" autocomplete="off" spellcheck="false" aria-label="Coin address"><button class="btn" type="submit">${icon("scroll-text")}Check lore</button></form><div id="loOut"></div></div>`;
      const out = $("#loOut", root), input = $("#loQ", root);
      $(".lo-form", root).onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (MINT.test(v)) look(v); else out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>Paste a coin's contract address (CA).</div></div>`; };
      if (MINT.test(arg || "")) { input.value = arg; look(arg); }

      async function look(mint) {
        history.replaceState(null, "", `#/lore/${mint}`);
        out.innerHTML = `<div class="card" style="margin-top:12px"><p class="muted" style="margin:0 0 6px">Reading its tweet, site and description…</p>${["70%", "95%", "88%", "60%"].map((w) => `<div class="skel lo-sk" style="width:${w}"></div>`).join("")}</div>`;
        let r;
        try { r = await B.api(`/api/lore?mint=${mint}`); }
        catch (e) { if (B.alive(root)) out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>${esc(e.message)}</div></div>`; return; }
        if (!B.alive(root)) return;
        const links = (r.links || []).map((l) => { const [ic, label] = LINK[l.kind] || ["link", "Link"]; return `<a class="btn btn-ghost btn-sm" href="${esc(l.url)}" target="_blank" rel="noopener nofollow">${icon(ic)}${esc(label)}</a>`; }).join("");
        out.innerHTML = `
          <div class="card" style="margin-top:12px">
            <div class="lo-coin">${B.avatar(r)}<div><b>${esc(r.name || fmt.short(r.mint))}</b> <span class="muted">${r.symbol ? "$" + esc(r.symbol) : ""}</span><div class="muted">${r.launched ? `Launched ${esc(fmt.ago(r.launched))} ago` : ""}${r.mcap ? ` · ${fmt.usd(r.mcap)} mcap` : ""}</div></div></div>
            ${r.story ? `<span class="lo-src">${icon(r.origin === "tweet" ? "twitter" : r.origin === "website" ? "globe" : r.origin === "description" ? "file-text" : "info")}${esc(ORIGIN[r.origin] || ORIGIN.unknown)}</span>
              ${r.oneLine ? `<p class="lo-one">${esc(r.oneLine)}</p>` : ""}<p class="lo-story">${esc(r.story)}</p>`
              : `<p class="lo-story">The story couldn't be written right now. The sources are below.</p>`}
          </div>
          ${r.tweet?.text ? `<div class="card" style="margin-top:12px"><span class="label">The tweet it links to</span><div class="lo-tweet" style="margin-top:8px">${esc(r.tweet.text)}<span class="muted">${esc(r.tweet.author || "")}${r.tweet.handle ? ` (@${esc(r.tweet.handle)})` : ""}${r.tweet.date ? ` · ${esc(r.tweet.date)}` : ""}</span></div></div>` : ""}
          ${r.description ? `<div class="card" style="margin-top:12px"><span class="label">Its own description</span><p class="lo-story" style="margin:8px 0 0">${esc(r.description)}</p></div>` : ""}
          ${r.missing?.length ? `<div class="card" style="margin-top:12px"><span class="label">Couldn't find</span><ul class="lo-miss">${r.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>` : ""}
          <div class="lo-links" style="margin-top:12px">${links}<a class="btn btn-ghost btn-sm" href="#/check/${esc(r.mint)}">${icon("shield-check")}Token check</a><a class="btn btn-ghost btn-sm" href="#/coin/${esc(r.mint)}">${icon("coins")}Coin page</a>${B.copyBtn(`${location.origin}/#/lore/${r.mint}`, "Copy link")}</div>
          <p class="note" style="margin-top:12px">The story is retold by AI from the sources above only. Lore is not a safety check: run Token check before you buy.</p>`;
      }
    },
  });
})();
