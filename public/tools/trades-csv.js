// Export my trades: a wallet's history as a CSV, built in the browser from /api/history pages. Read-only.
(() => {
  // ---------- pure helpers (test/trades-csv.test.js loads this file too) ----------
  const text = (raw, d) => { const v = BigInt(raw), n = v < 0n, s = (n ? -v : v).toString().padStart(d + 1, "0"), f = d ? s.slice(-d).replace(/0+$/, "") : ""; return (n ? "-" : "") + (d ? s.slice(0, -d) : s) + (f ? "." + f : ""); };
  // Coin names are free text: quote them, and defuse ones a spreadsheet would run as a formula.
  const cell = (v) => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const HEAD = "date_utc,type,coin,coin_address,coin_change,sol_change,network_fee_sol,signature";
  function csv(rows, names = {}) {
    return [HEAD, ...rows.map((r) => [
      r.time ? new Date(r.time * 1000).toISOString().slice(0, 19).replace("T", " ") : "", r.type, cell(names[r.mint] || (r.mint ? "" : "SOL")), r.mint || "",
      r.raw != null ? text(r.raw, r.decimals ?? 0) : "", text(r.sol, 9), text(r.fee, 9), r.sig].join(","))].join("\n") + "\n";
  }
  // Inclusive UTC days "YYYY-MM-DD" → [from, to) in seconds.
  function range(from, to) {
    const a = Date.parse(from + "T00:00:00Z") / 1000, b = Date.parse(to + "T00:00:00Z") / 1000 + 86_400;
    return Number.isFinite(a) && Number.isFinite(b) && a < b ? [a, b] : null;
  }
  if (typeof module !== "undefined") module.exports = { text, cell, csv, range, HEAD };
  if (typeof window === "undefined" || !window.B) return;

  const { $, esc, icon, fmt, api, alive } = B;
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, MAX_PAGES = 20; // 2,000 transactions
  const CSS = `<style id="tc-css">
    .tc-two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}.tc-two .field,.tc-two .input{min-width:0;width:100%}.tc-two .input{padding-inline:8px}.tc-chips{margin-bottom:14px}
    #tcOut{display:flex;flex-direction:column;gap:12px;margin-top:14px}#tcOut .card+.card{margin-top:0}
    .tc-rows .row{cursor:default}.tc-go{margin-top:14px}
  </style>`;
  const notice = (kind, t) => `<div class="notice ${kind}">${icon("circle-alert")}<div>${esc(t)}</div></div>`;
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const LABEL = { buy: "Buys", sell: "Sells", received: "Received", sent: "Sent", failed: "Failed", fee: "Fee only", other: "Couldn't classify" };

  B.tool({
    id: "trades-csv", group: "Wallets", title: "Export my trades", desc: "A wallet's trades and transfers as a CSV", icon: "file-down", order: 12,
    render(root, arg) {
      if (!document.getElementById("tc-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      const now = Date.now(), year = new Date(now).getUTCFullYear();
      const PICK = [["Last 30 days", day(now - 29 * 864e5), day(now)], [String(year), `${year}-01-01`, day(now)], [String(year - 1), `${year - 1}-01-01`, `${year - 1}-12-31`]];
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Export my trades</h1>
        <p class="page-sub">Download a wallet's buys, sells and transfers as a spreadsheet file, one line each, with the SOL change and fee. This is your history, not a tax calculation.</p>
        <form class="card"><div class="field"><label for="tcW">Wallet</label><input class="input mono" id="tcW" placeholder="Wallet address" autocomplete="off" spellcheck="false"></div>
          <div class="chips tc-chips">${PICK.map(([t], i) => `<button type="button" class="chip" data-p="${i}">${t}</button>`).join("")}</div>
          <div class="tc-two"><div class="field"><label for="tcA">From</label><input class="input" type="date" id="tcA" value="${PICK[0][1]}"></div><div class="field"><label for="tcB">To</label><input class="input" type="date" id="tcB" value="${PICK[0][2]}"></div></div>
          <button class="btn btn-wide" type="submit">${icon("search")}Read history</button></form><div id="tcOut"></div></div>`;
      const W = $("#tcW", root), a = $("#tcA", root), b = $("#tcB", root), out = $("#tcOut", root), go = $("form button[type=submit]", root);
      W.value = ADDR.test(arg || "") ? arg : window.wallet.address || "";
      root.querySelectorAll("[data-p]").forEach((c) => (c.onclick = () => { [, a.value, b.value] = PICK[+c.dataset.p]; out.innerHTML = ""; }));
      $("form", root).oninput = () => (out.innerHTML = ""); // a file made for other dates must not stay on offer
      $("form", root).onsubmit = (e) => {
        e.preventDefault();
        const w = W.value.trim(), r = range(a.value, b.value);
        if (!ADDR.test(w)) { out.innerHTML = notice("warn", "Paste a Solana wallet address."); return; }
        if (!r) { out.innerHTML = notice("warn", "Pick a From date that isn't after the To date."); return; }
        const dates = `${a.value}_${b.value}`;
        out.innerHTML = "";
        B.busy(go, (step) => read(w, r, dates, step));
      };

      async function read(w, [from, to], dates, step) {
        let before = "", rows = [], seen = 0, oldest = null, done = false, err = null;
        for (let p = 0; p < MAX_PAGES && !done; p++) {
          step(seen ? `Read ${seen.toLocaleString("en-US")} transactions…` : "Reading…");
          let r;
          try { r = await api(`/api/history?address=${w}${before ? `&before=${before}` : ""}`); } catch (e) { err = e; break; }
          if (!alive(root)) return;
          seen += r.read; rows.push(...r.rows); if (r.oldest) oldest = r.oldest;
          if (!r.next || r.next === before || (oldest && oldest < from)) done = true;
          before = r.next;
        }
        if (err && !seen) { out.innerHTML = notice("err", err.message); return; }
        rows = rows.filter((r) => r.time && r.time >= from && r.time < to);
        const mints = [...new Set(rows.map((r) => r.mint).filter(Boolean))], names = {};
        for (let i = 0; i < Math.min(mints.length, 500); i += 50) {
          step("Getting coin names…");
          for (const c of await api(`/api/tokens?ids=${mints.slice(i, i + 50).join(",")}`).catch(() => [])) names[c.mint] = c.symbol || c.name;
        }
        if (alive(root)) show(rows, names, { w, dates, seen, partial: !done, oldest, err });
      }
      function show(rows, names, m) {
        const N = (x) => x.toLocaleString("en-US"), count = {};
        for (const r of rows) count[r.type] = (count[r.type] || 0) + 1;
        const gap = m.partial ? notice("warn", `${m.err ? "The history service stopped answering." : `This wallet is busy: we read its newest ${N(m.seen)} transactions and stopped.`} Nothing before ${day(m.oldest * 1000)} is included, so the file is incomplete if your dates go back further.`) : "";
        if (!rows.length) { out.innerHTML = `${gap}<div class="card"><div class="empty">No trades or transfers in these dates.</div></div>`; return; }
        out.innerHTML = `${gap}<div class="card"><span class="label">Lines in your file</span><div class="big">${N(rows.length)}</div>
            <div style="margin-top:10px">${Object.keys(LABEL).filter((k) => count[k]).map((k) => `<div class="kv"><span>${LABEL[k]}</span><span class="num">${N(count[k])}</span></div>`).join("")}</div>
            <button class="btn btn-wide tc-go" data-get>${icon("file-down")}Download CSV</button></div>
          <div class="card"><div class="card-h"><h3>Newest first</h3></div><div class="rows tc-rows">${rows.slice(0, 10).map((r) => `<div class="row"><div class="row-main"><div class="row-name">${esc(LABEL[r.type].replace(/^Buys$/, "Buy").replace(/^Sells$/, "Sell"))} ${esc(r.mint ? names[r.mint] || fmt.short(r.mint) : "")}</div><div class="row-sub">${day(r.time * 1000)} · <a href="${esc(B.solscan(r.sig))}" target="_blank" rel="noopener">View</a></div></div><div class="row-r num ${r.sol[0] === "-" ? "down" : "up"}">${fmt.sol(r.sol, 4)} SOL</div></div>`).join("")}</div></div>
          <p class="note">Times are UTC. sol_change is everything the transaction did to the wallet's SOL, network fee and account rent included, so don't subtract the fee again. App and bot fees are inside it too. Lines marked other are swaps between two coins, staking and similar: check those yourself. Coins bought with USDC also show as other. Coins someone sent to an account you already had can be missing, because those transactions don't always name your wallet.</p>`;
        $("[data-get]", out).onclick = () => { const l = document.createElement("a"); l.href = URL.createObjectURL(new Blob([csv(rows, names)], { type: "text/csv" })); l.download = `solana-${m.w.slice(0, 4)}-${m.dates}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 1000); };
      }
    },
  });
})();
