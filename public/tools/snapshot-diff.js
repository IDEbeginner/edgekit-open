// Compare snapshots: who joined, left, added or sold between an older Holder snapshot CSV and now (or a second CSV).
// The CSVs stay in the browser; only the live snapshot is read from /api/data/holders.
(() => {
  // ---------- pure helpers (test/snapshot-diff.test.js loads this file too) ----------
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const SCALE = 20; // amounts are exact decimal text; compare them as integers at 20 places
  const big = (t) => { const m = /^(\d+)(?:\.(\d{1,20}))?$/.exec(String(t).trim()); return m ? BigInt(m[1] + (m[2] || "").padEnd(SCALE, "0")) : null; };
  // Holder snapshot's CSV (owner,amount,percent,label) → Map owner → {amount, label}. Throws on anything else.
  function parse(text) {
    const rows = String(text).replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
    if (!/^owner,amount,percent,label$/i.test((rows[0] || "").trim())) throw new Error("That isn't a CSV from Holder snapshot. Its first line should be owner,amount,percent,label.");
    const out = new Map();
    rows.slice(1).forEach((l, i) => {
      const [owner, amount, , ...rest] = l.split(","), a = big(amount ?? "");
      if (!ADDR.test(owner) || a == null) throw new Error(`Line ${i + 2} of the CSV can't be read.`);
      out.set(owner, { amount: a, label: rest.join(",").replace(/^"|"$/g, "") || null });
    });
    if (!out.size) throw new Error("That CSV has no holders in it.");
    return out;
  }
  // Pools, curves and program accounts (labelled on either side) are left out: they aren't holders who decide.
  function diff(before, after) {
    const skip = (o) => before.get(o)?.label || after.get(o)?.label;
    const r = { joined: [], left: [], added: [], reduced: [], same: [], before: 0, after: 0 };
    for (const [owner, b] of before) {
      if (skip(owner)) continue;
      r.before++;
      const now = after.get(owner)?.amount ?? 0n, was = b.amount, row = { owner, was, now, change: now - was };
      (now === 0n ? r.left : now > was ? r.added : now < was ? r.reduced : r.same).push(row);
    }
    for (const [owner, a] of after) if (!skip(owner)) { r.after++; if (!before.has(owner)) r.joined.push({ owner, was: 0n, now: a.amount, change: a.amount }); }
    const abs = (n) => (n < 0n ? -n : n), bySize = (x, y) => (abs(y.change) > abs(x.change) ? 1 : abs(y.change) < abs(x.change) ? -1 : 0);
    for (const k of ["joined", "left", "added", "reduced"]) r[k].sort(bySize);
    r.stayed = r.before - r.left.length;
    r.kept = [...r.added, ...r.same]; // hold at least what they held then
    return r;
  }
  const toNum = (v) => Number(v / 10n ** 14n) / 1e6; // display only
  const exact = (v) => { const n = v < 0n, s = (n ? -v : v).toString().padStart(SCALE + 1, "0"), f = s.slice(-SCALE).replace(/0+$/, ""); return (n ? "-" : "") + s.slice(0, -SCALE) + (f ? "." + f : ""); };
  const csv = (r) => ["owner,status,before,after,change", ...[["joined", r.joined], ["left", r.left], ["added", r.added], ["reduced", r.reduced], ["same", r.same]].flatMap(([s, l]) => l.map((x) => [x.owner, s, exact(x.was), exact(x.now), exact(x.change)].join(",")))].join("\n") + "\n";
  if (typeof module !== "undefined") module.exports = { parse, diff, csv, exact, toNum, big };
  if (typeof window === "undefined" || !window.B) return;

  const { $, esc, icon, fmt, api, alive, skeleton, copyBtn } = B;
  const CSS = `<style id="sd-css">
    .sd-stack{display:flex;flex-direction:column;gap:14px}.sd-stack .card+.card{margin-top:0}
    .sd-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.sd-grid>div{padding:12px;border-radius:12px;background:var(--g1)}
    .sd-grid b{display:block;font-size:20px;margin-top:2px}
    .sd-file{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sd-file .muted{font-size:13px;overflow-wrap:anywhere;min-width:0}
    .sd-tabs{flex-wrap:wrap;margin-bottom:8px}.sd-rows .row{cursor:default}
  </style>`;
  const notice = (kind, t) => `<div class="notice ${kind}">${icon("circle-alert")}<div>${esc(t)}</div></div>`;
  const save = (name, text) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };

  B.tool({
    id: "snapshot-diff", group: "Data", title: "Compare snapshots", desc: "Who joined, left, added or sold since an older snapshot", icon: "history", order: 12,
    render(root, arg) {
      if (!document.getElementById("sd-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      let old = null, later = null, mode = "now";
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Compare snapshots</h1>
        <p class="page-sub">Load a CSV you saved from <a href="#/holders">Holder snapshot</a> and see how the holders changed since. The file stays in your browser.</p>
        <div class="card"><div class="field"><label>Older snapshot</label><div class="sd-file"><label class="btn btn-ghost btn-sm">${icon("upload")}Choose CSV<input type="file" accept=".csv,text/csv" hidden data-f="old"></label><span class="muted" data-n="old">No file yet</span></div></div>
          <div class="field"><label>Compare with</label><div class="seg" id="sdMode"><button type="button" class="on" data-m="now">Holders now</button><button type="button" data-m="file">A later CSV</button></div></div>
          <div class="field" data-for="now"><label for="sdMint">Coin address</label><input class="input mono" id="sdMint" placeholder="Paste the coin's address (CA)" autocomplete="off" spellcheck="false"></div>
          <div class="field" data-for="file" hidden><label>Later snapshot</label><div class="sd-file"><label class="btn btn-ghost btn-sm">${icon("upload")}Choose CSV<input type="file" accept=".csv,text/csv" hidden data-f="later"></label><span class="muted" data-n="later">No file yet</span></div></div>
          <button class="btn btn-wide" id="sdGo">${icon("users")}Compare</button><div id="sdMsg"></div></div>
        <div id="sdOut" style="margin-top:14px"></div></div>`;
      const out = $("#sdOut", root), msg = $("#sdMsg", root), mint = $("#sdMint", root);
      if (ADDR.test(arg || "")) mint.value = arg;
      const say = (t, kind = "warn") => (msg.innerHTML = t ? `<div style="margin-top:12px">${notice(kind, t)}</div>` : "");
      root.querySelectorAll("[data-f]").forEach((f) => (f.onchange = async () => {
        const file = f.files[0]; if (!file) return;
        say(""); out.innerHTML = "";
        let map = null;
        try { if (file.size > 10_000_000) throw new Error("That file is too big to be a holder snapshot."); map = parse(await file.text()); } catch (e) { say(e.message); }
        if (f.dataset.f === "old") old = map; else later = map;
        $(`[data-n="${f.dataset.f}"]`, root).textContent = map ? `${file.name} (${map.size.toLocaleString("en-US")} holders)` : "No file yet";
        // Holder snapshot names its file holders-<coin>.csv: fill the coin in.
        const m = /holders-([1-9A-HJ-NP-Za-km-z]{32,44})/.exec(file.name);
        if (map && m && !mint.value) mint.value = m[1];
        f.value = "";
      }));
      $("#sdMode", root).querySelectorAll("button").forEach((b) => (b.onclick = () => {
        mode = b.dataset.m; out.innerHTML = ""; say("");
        $("#sdMode", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        root.querySelectorAll("[data-for]").forEach((x) => (x.hidden = x.dataset.for !== mode));
      }));
      $("#sdGo", root).onclick = (ev) => B.busy(ev.currentTarget, async (step) => {
        say("");
        if (!old) return say("Choose the older snapshot first.");
        let after = later, capped = false;
        if (mode === "now") {
          if (!ADDR.test(mint.value.trim())) return say("Paste the coin's address.");
          step("Reading holders…"); out.innerHTML = `<p class="note" style="margin-bottom:10px">Big coins can take up to a minute.</p><div class="card">${skeleton(4)}</div>`;
          let s;
          try { s = await api(`/api/data/holders?mint=${mint.value.trim()}`); } catch (e) { if (alive(root)) { out.innerHTML = ""; say(e.message, "err"); } return; }
          if (!alive(root)) return;
          capped = s.capped;
          const p = 10n ** BigInt(SCALE - s.decimals);
          after = new Map(s.holders.map((h) => [h.owner, { amount: BigInt(h.amount) * p, label: h.label }]));
        } else if (!after) return say("Choose the later snapshot too.");
        show(diff(old, after), capped || old.size >= 20_000);
      });

      function show(r, partial) {
        if (!r.before) { out.innerHTML = notice("warn", "The older snapshot only holds pools and program accounts."); return; }
        const none = r.stayed === 0 && r.before > 5;
        const TABS = [["left", "Left", r.left], ["joined", "Joined", r.joined], ["added", "Added", r.added], ["reduced", "Sold some", r.reduced]];
        let tab = TABS.find((t) => t[2].length)?.[0] || "left";
        const paint = () => {
          const list = TABS.find((t) => t[0] === tab)[2], N = (x) => x.toLocaleString("en-US");
          out.innerHTML = `<div class="sd-stack">
            ${none ? notice("warn", "Not one wallet is in both snapshots. Check that they are for the same coin.") : ""}
            ${partial ? notice("warn", "One of these snapshots may be partial: only the first 20,000 token accounts are read. Some wallets shown as joined or left may be wrong.") : ""}
            <div class="card"><span class="label">Still holding</span><div class="big">${Math.floor((r.stayed / r.before) * 1000) / 10}%</div>
              <p class="muted" style="margin:4px 0 12px">${N(r.stayed)} of the ${N(r.before)} wallets in the older snapshot. There ${r.after === 1 ? "is" : "are"} ${N(r.after)} now.</p>
              <div class="sd-grid">${TABS.map(([, t, l]) => `<div><span class="muted">${t}</span><b class="num">${N(l.length)}</b></div>`).join("")}</div></div>
            <div class="card"><div class="card-h"><h3>Biggest changes</h3></div><div class="seg sd-tabs">${TABS.map(([k, t]) => `<button type="button" data-t="${k}" class="${k === tab ? "on" : ""}">${t}</button>`).join("")}</div>
              ${list.length ? `<div class="rows sd-rows">${list.slice(0, 25).map((x) => `<div class="row"><div class="row-main"><div class="row-name">${copyBtn(x.owner)}</div><div class="row-sub">${fmt.num(toNum(x.was))} → ${fmt.num(toNum(x.now))}</div></div><div class="row-r num ${x.change > 0n ? "up" : "down"}">${x.change > 0n ? "+" : "-"}${fmt.num(Math.abs(toNum(x.change)))}</div></div>`).join("")}</div>${list.length > 25 ? `<p class="note" style="margin:8px 0 0">And ${N(list.length - 25)} more in the CSV.</p>` : ""}` : `<div class="empty">No wallets here.</div>`}</div>
            <div class="links"><button class="btn btn-sm" data-csv>${icon("download")}Download changes</button>${r.kept.length ? `<button class="btn btn-ghost btn-sm" data-loyal>${icon("gift")}Wallets holding as much or more (${N(r.kept.length)})</button>` : ""}</div>
            <p class="note">Two snapshots show two moments. A wallet that sold and bought back in between looks unchanged, and coins moved to a second wallet look like one left and one joined. Pools and program accounts are left out.</p></div>`;
          out.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => { tab = b.dataset.t; paint(); }));
          $("[data-csv]", out).onclick = () => save("holder-changes.csv", csv(r));
          const l = $("[data-loyal]", out); if (l) l.onclick = () => save("loyal-holders.csv", "owner\n" + r.kept.map((x) => x.owner).join("\n") + "\n");
        };
        paint();
      }
    },
  });
})();
