// Rent refund: the surplus rent in token accounts you keep. Solana has lowered its rent minimum, so accounts opened
// before hold more SOL than they need. The server builds unsigned transactions (src/tools.js); the wallet signs.
// Reclaim rent (utilities.js) is the other half: it closes empty accounts.
(() => {
  const { $, esc, icon, fmt, api, post, alive } = B;
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, SHOW = 10;
  const CSS = `<style id="rr-css">
    .rr-form{display:flex;gap:8px;padding:10px}.rr-form .input{flex:1;min-width:0}
    #rrOut{display:flex;flex-direction:column;gap:12px;margin-top:12px}#rrOut .card+.card{margin-top:0}
    .rr-go{margin-top:16px}
    .rr-row{cursor:default}
  </style>`;
  const sol = (l) => `${fmt.sol(l, 6)} SOL`;
  const s = (n) => (n === 1 ? "" : "s");
  const notice = (kind, html) => `<div class="notice ${kind}">${icon(kind === "err" ? "circle-alert" : "info")}<div>${html}</div></div>`;

  // One wallet prompt for every transaction, then three at a time. Never resends.
  async function signSend(txs, step) {
    step(txs.length > 1 ? `Approve ${txs.length} transactions…` : "Approve in your wallet…");
    const signed = await window.wallet.signAll(txs), res = [];
    let next = 0, done = 0;
    const run = async () => {
      while (next < signed.length) {
        const i = next++;
        try { res[i] = { ok: true, sig: await B.sendSigned(signed[i]) }; }
        catch (e) { res[i] = { ok: false, sig: e.signature || null, error: e.message || "Didn't go through." }; }
        step(`Sent ${++done} of ${signed.length}…`);
      }
    };
    await Promise.all([run(), run(), run()]);
    return res;
  }

  B.tool({
    id: "rent-refund", group: "Token", title: "Rent refund", desc: "Get surplus SOL back from token accounts you keep", icon: "circle-dollar-sign", order: 21,
    render(root, arg) {
      if (!document.getElementById("rr-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Rent refund</h1>
        <p class="page-sub">Solana now asks for less rent on each token account. Accounts opened before still hold the old amount. Get the difference back and keep your coins and accounts as they are.</p>
        <form class="rr-form card"><input class="input mono" id="rrW" placeholder="Wallet address" autocomplete="off" spellcheck="false" aria-label="Wallet address"><button class="btn" type="submit">${icon("search")}Check</button></form>
        <div id="rrOut"></div></div>`;
      const out = $("#rrOut", root), input = $("#rrW", root);
      let shown = null, run = 0;
      const connectBtn = `<button class="btn btn-wide rr-go" data-connect>${icon("wallet")}Connect wallet</button>`;
      const wireConnect = () => { const b = $("[data-connect]", out); if (b) b.onclick = B.connect; };
      $(".rr-form", root).onsubmit = (e) => { e.preventDefault(); look(input.value.trim()); };

      const onWallet = () => {
        if (!alive(root)) return window.removeEventListener("wallet", onWallet);
        const a = window.wallet.address;
        if (a && (!input.value || input.value.trim() === a)) { input.value = a; look(a); }
        else if (shown) paint();
      };
      window.addEventListener("wallet", onWallet);
      const start = ADDR.test(arg || "") ? arg : window.wallet.address || "";
      if (start) { input.value = start; look(start); }
      else { out.innerHTML = `<div class="card"><p class="muted" style="margin:0">Paste any wallet to see what it could get back, or connect yours.</p>${connectBtn}</div>`; wireConnect(); }

      async function look(w) {
        const me = ++run; shown = null;
        if (!ADDR.test(w)) { out.innerHTML = notice("err", "Paste a Solana wallet address."); return; }
        history.replaceState(null, "", `#/rent-refund/${w}`);
        out.innerHTML = `<div class="card">${B.skeleton(3)}</div>`;
        await B.config();
        if (!alive(root) || me !== run) return;
        if (B.cfg.blocked) { out.innerHTML = B.blockedNotice(); return; }
        let r;
        try { r = await post("/api/tools/excess", { wallet: w }); }
        catch (e) {
          if (!alive(root) || me !== run) return;
          out.innerHTML = notice("err", `${esc(e.message)} <button class="btn btn-ghost btn-sm" data-retry>Try again</button>`);
          $("[data-retry]", out).onclick = () => look(w);
          return;
        }
        if (!alive(root) || me !== run) return;
        shown = { w, r, coins: [] };
        paint();
        const mints = [...new Set(r.summary.accounts.slice(0, SHOW).map((a) => a.mint))];
        if (!mints.length) return;
        const coins = await api(`/api/tokens?ids=${mints.join(",")}`).catch(() => []);
        if (!alive(root) || me !== run || !shown) return;
        shown.coins = coins; paint();
      }

      function paint() {
        const { w, r, coins } = shown, x = r.summary, empty = x.skipped?.empty || 0;
        const emptyNote = empty ? `<div class="card"><p class="muted" style="margin:0 0 10px">This wallet also has ${empty} empty account${s(empty)}. Closing ${empty === 1 ? "it" : "them"} returns the full rent.</p><a class="btn btn-ghost btn-sm" href="#/reclaim">${icon("recycle")}Open Reclaim rent</a></div>` : "";
        if (!x.count) {
          out.innerHTML = `<div class="card"><div class="empty">No surplus worth withdrawing here. Accounts opened since the last rent cut already hold the new, lower amount.</div></div>${emptyNote}`;
          return;
        }
        const mine = window.wallet.address === w;
        const rows = x.accounts.slice(0, SHOW).map((a) => {
          const c = coins.find((y) => y.mint === a.mint);
          return `<div class="row rr-row">${B.avatar(c)}<div class="row-main"><div class="row-name">${esc(c?.name || fmt.short(a.mint))}</div><div class="row-sub">${esc(c?.symbol || "Account " + fmt.short(a.address))}</div></div><div class="row-r num">${sol(a.lamports)}</div></div>`;
        }).join("");
        out.innerHTML = `<div class="card">
            <div class="label">${mine ? "You get back" : "This wallet can get back"}</div><div class="big">${sol(x.lamports)}</div>
            <p class="muted" style="margin:4px 0 10px">From ${x.count} account${s(x.count)}. They stay open and the coins in them don't move.</p>
            <div class="kv"><span>Network fee</span><span class="num">about ${sol(x.fees)}</span></div>
            <div class="kv"><span>Transactions to approve</span><span class="num">${r.txs.length}</span></div>
            ${x.more ? `<p class="note" style="margin:8px 0 0">${x.more} more after this. Check again once these are done.</p>` : ""}
            ${mine ? `<button class="btn btn-wide rr-go" data-go>${icon("circle-dollar-sign")}Get ${sol(x.lamports)} back</button>` : `<p class="note" style="margin:12px 0 0">Only the owner can withdraw it, and it goes to the same wallet.</p>${connectBtn}`}
          </div>
          <div class="card"><div class="card-h"><h3>Where it comes from</h3></div><div class="rows">${rows}</div>${x.count > SHOW ? `<p class="note" style="margin:8px 0 0">And ${x.count - SHOW} more.</p>` : ""}</div>${emptyNote}`;
        wireConnect();
        const go = $("[data-go]", out);
        if (go) go.onclick = () => B.busy(go, async (step) => {
          try {
            step("Building…");
            const fresh = await post("/api/tools/excess", { wallet: w }); // fresh blockhash and amounts
            if (!fresh.txs.length) throw new Error("Nothing left to withdraw.");
            const res = await signSend(fresh.txs, step);
            if (!alive(root)) return;
            done(w, fresh, res);
          } catch (e) { B.fail(e); }
        });
      }

      function done(w, r, res) {
        shown = null;
        const ok = res.filter((x) => x.ok).length, all = ok === res.length;
        out.innerHTML = `<div class="card"><h3 style="margin:0 0 10px">${all ? `${sol(r.summary.lamports)} is back in your wallet` : `${ok} of ${res.length} transactions went through`}</h3>
          <div class="rows">${res.map((x, i) => `<div class="row rr-row"><div class="row-main"><div class="row-name">Transaction ${i + 1}</div><div class="row-sub ${x.ok ? "up" : "down"}">${x.ok ? "Confirmed" : esc(x.error)}</div></div><div class="row-r">${x.sig ? `<a class="btn btn-ghost btn-sm" href="${esc(B.solscan(x.sig))}" target="_blank" rel="noopener">View${icon("external-link")}</a>` : ""}</div></div>`).join("")}</div>
          <button class="btn btn-ghost btn-sm" style="margin-top:12px" data-again>${icon("refresh-cw")}Check again</button></div>`;
        $("[data-again]", out).onclick = () => look(w);
      }
    },
  });
})();
