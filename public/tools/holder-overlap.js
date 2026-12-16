// Shared holders: the wallets that hold both of two coins, and how much of each they own.
// Read-only: two live snapshots from /api/data/holders, compared in the browser.
(() => {
  // ---------- pure helpers (test/holder-overlap.test.js loads this file too) ----------
  // Percent of supply, 2 dp, rounded down.
  const share = (raw, supply) => (supply > 0n ? Number((raw * 10_000n) / supply) / 100 : null);
  // a, b = /api/data/holders replies. Labelled accounts (pools, curves, programs) aren't people: left out.
  function overlap(a, b) {
    const people = (s) => s.holders.filter((h) => !h.label);
    const pa = people(a), pb = people(b), rank = new Map(pb.map((h, i) => [h.owner, { raw: BigInt(h.amount), i }]));
    const sa = BigInt(a.supply), sb = BigInt(b.supply);
    let ra = 0n, rb = 0n, top = 0;
    const both = [];
    pa.forEach((h, i) => {
      const o = rank.get(h.owner); if (!o) return;
      const raw = BigInt(h.amount); ra += raw; rb += o.raw;
      if (i < 20 && o.i < 20) top++;
      both.push({ owner: h.owner, a: raw.toString(), b: o.raw.toString(), pa: share(raw, sa), pb: share(o.raw, sb) });
    });
    both.sort((x, y) => y.pa + y.pb - (x.pa + x.pb) || (x.owner < y.owner ? -1 : 1));
    const of = (n, t) => (t ? Math.floor((n / t) * 1000) / 10 : 0);
    return { both, countA: pa.length, countB: pb.length, ofA: of(both.length, pa.length), ofB: of(both.length, pb.length), shareA: share(ra, sa), shareB: share(rb, sb), top20: top };
  }
  function text(raw, d) { const s = String(raw).padStart(d + 1, "0"), f = d ? s.slice(-d).replace(/0+$/, "") : ""; return (d ? s.slice(0, -d) : s) + (f ? "." + f : ""); }
  const csv = (r, da, db) => ["owner,amount_a,percent_a,amount_b,percent_b", ...r.both.map((x) => [x.owner, text(x.a, da), x.pa ?? "", text(x.b, db), x.pb ?? ""].join(","))].join("\n") + "\n";
  if (typeof module !== "undefined") module.exports = { overlap, csv, text };
  if (typeof window === "undefined" || !window.B) return;

  const { $, esc, icon, fmt, api, alive, skeleton, copyBtn } = B;
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const CSS = `<style id="ho-css">
    .ho-stack{display:flex;flex-direction:column;gap:14px}.ho-stack .card+.card{margin-top:0}
    .ho-coins{display:grid;grid-template-columns:1fr 1fr;gap:10px}.ho-coins>div{padding:12px;border-radius:12px;background:var(--g1);min-width:0}
    .ho-coins b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ho-coins .big{font-size:22px;margin:6px 0 2px}.ho-coins .muted{font-size:13px}
    .ho-rows .row{cursor:default}.ho-r{display:flex;flex-direction:column;align-items:flex-end;gap:2px;font-size:13px}
  </style>`;
  const notice = (kind, t) => `<div class="notice ${kind}">${icon("circle-alert")}<div>${esc(t)}</div></div>`;

  B.tool({
    id: "holder-overlap", group: "Data", title: "Shared holders", desc: "Which wallets hold two coins, and how much of each", icon: "layers", order: 14,
    render(root, arg) {
      if (!document.getElementById("ho-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Shared holders</h1>
        <p class="page-sub">Paste two coins to see which wallets hold both, and how much of each supply they own together.</p>
        <form class="card"><div class="field"><label for="hoA">First coin</label><input class="input mono" id="hoA" placeholder="Coin address (CA)" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label for="hoB">Second coin</label><input class="input mono" id="hoB" placeholder="Coin address (CA)" autocomplete="off" spellcheck="false"></div>
          <button class="btn btn-wide" type="submit">${icon("layers")}Compare holders</button></form><div id="hoOut" style="margin-top:14px"></div></div>`;
      const A = $("#hoA", root), Bx = $("#hoB", root), out = $("#hoOut", root), btn = $("form button", root);
      const [x, y] = String(arg || "").split("/");
      if (ADDR.test(x || "")) A.value = x;
      if (ADDR.test(y || "")) Bx.value = y;
      $("form", root).onsubmit = (e) => { e.preventDefault(); go(); };
      if (A.value && Bx.value) go();

      function go() {
        const a = A.value.trim(), b = Bx.value.trim();
        if (!ADDR.test(a) || !ADDR.test(b)) { out.innerHTML = notice("warn", "Paste two coin addresses (CA)."); return; }
        if (a === b) { out.innerHTML = notice("warn", "That's the same coin twice."); return; }
        history.replaceState(null, "", `#/holder-overlap/${a}/${b}`);
        B.busy(btn, async (step) => {
          step("Reading holders…");
          out.innerHTML = `<p class="note" style="margin-bottom:10px">Big coins can take up to a minute: every holder account is read from chain.</p><div class="card">${skeleton(5)}</div>`;
          let sa, sb, meta = [];
          try { [sa, sb, meta] = await Promise.all([api(`/api/data/holders?mint=${a}`), api(`/api/data/holders?mint=${b}`), api(`/api/tokens?ids=${a},${b}`).catch(() => [])]); }
          catch (e) { if (alive(root)) out.innerHTML = notice("err", e.message); return; }
          if (alive(root)) show(sa, sb, meta);
        });
      }
      function show(sa, sb, meta) {
        const r = overlap(sa, sb), N = (n) => n.toLocaleString("en-US"), coin = (m) => meta.find((c) => c.mint === m), name = (m) => coin(m)?.symbol || coin(m)?.name || fmt.short(m);
        const na = name(sa.mint), nb = name(sb.mint), n = r.both.length;
        const cell = (nm, count, of, sh) => `<div><b>${esc(nm)}</b><div class="big num">${sh ?? "–"}%</div><span class="muted">of supply, held by ${of}% of its ${N(count)} holders</span></div>`;
        out.innerHTML = `<div class="ho-stack">
          ${sa.capped || sb.capped ? notice("warn", "At least one coin has more than 20,000 token accounts. Only the first 20,000 were read, so the real overlap is likely bigger.") : ""}
          <div class="card"><span class="label">Wallets holding both</span><div class="big">${N(n)}</div>
            <p class="muted" style="margin:4px 0 12px">${n ? (r.top20 ? `${r.top20} of them ${r.top20 === 1 ? "is" : "are"} in the top 20 holders of both coins.` : "None of them is in the top 20 of both coins.") : "No wallet holds both coins right now."}</p>
            ${n ? `<div class="ho-coins">${cell(na, r.countA, r.ofA, r.shareA)}${cell(nb, r.countB, r.ofB, r.shareB)}</div>` : ""}</div>
          ${n ? `<div class="card"><div class="card-h"><h3>Biggest shared wallets</h3></div><div class="rows ho-rows">${r.both.slice(0, 25).map((h) => `<div class="row"><div class="row-main"><div class="row-name">${copyBtn(h.owner)}</div><div class="row-sub"><a href="#/wallet-lookup/${esc(h.owner)}">See its coins</a></div></div><div class="row-r ho-r num"><span>${h.pa}% ${esc(na)}</span><span>${h.pb}% ${esc(nb)}</span></div></div>`).join("")}</div>${n > 25 ? `<p class="note" style="margin:8px 0 0">And ${N(n - 25)} more in the CSV.</p>` : ""}</div>
          <div class="links"><button class="btn btn-sm" data-csv>${icon("download")}Download CSV</button></div>` : ""}
          <p class="note">Shared holders can be one team, or just people who like both coins. An exchange wallet holds coins for many customers and can show up here too. Pools and program accounts are left out.</p></div>`;
        const c = $("[data-csv]", out);
        if (c) c.onclick = () => { const l = document.createElement("a"); l.href = URL.createObjectURL(new Blob([csv(r, sa.decimals, sb.decimals)], { type: "text/csv" })); l.download = "holder-overlap.csv"; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 1000); };
      }
    },
  });
})();
