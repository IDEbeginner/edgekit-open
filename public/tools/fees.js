// Unclaimed fees: one wallet's creator and trading fees across pump.fun, LaunchLab, Meteora DBC and Meteora pools.
// Read-only: it calls each launchpad's existing claim lookup and links to that page for the claim itself.
(() => {
  const { $, esc, icon, fmt } = B;
  const SOL_MINT = "So11111111111111111111111111111111111111112";
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const CSS = `<style id="fees-css">
    .fe-form{display:flex;gap:8px;padding:10px}.fe-form .input{flex:1;min-width:0}
    .fe-total{margin-top:12px}.fe-total .big{font-size:34px;font-weight:600;letter-spacing:-.02em}
    .fe-pad{margin-top:12px}.fe-pad-h{display:flex;align-items:center;gap:10px;justify-content:space-between}
    .fe-pad-h b{font-size:15px}.fe-pad-h .muted{font-size:13px}
    .fe-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid var(--line);font-size:14px;overflow-wrap:anywhere}
    .fe-row:first-of-type{border-top:0}.fe-row .muted{flex:none}
    .fe-none{color:var(--muted);font-size:13.5px}
  </style>`;

  // Each launchpad: its lookup, how to turn the reply into rows { label, mint, raw, decimals, shown? }, and its claim page.
  const PADS = [
    { key: "pump", name: "pump.fun", page: "#/claim", url: "/api/launch/claim", body: (w) => ({ wallet: w, quoteMints: B.store.get("launchPairs", []) }),
      rows: (r) => [
        ...(BigInt(r.totalLamports || 0) > 0n ? [{ label: "SOL creator fees", mint: SOL_MINT, raw: r.totalLamports, decimals: 9 }] : []),
        ...(r.tokens || []).map((t) => ({ label: `${t.symbol} creator fees`, mint: t.mint, raw: t.total, decimals: t.decimals })),
      ] },
    { key: "launchlab", name: "LaunchLab", page: "#/launchlab-claim", url: "/api/launchlab/claim", body: (w) => ({ wallet: w, quoteMints: B.store.get("launchlabPairs", []) }),
      rows: (r) => (r.fees || []).map((f) => ({ label: `${f.symbol} creator fees`, mint: f.mint, raw: f.amount, decimals: f.decimals })) },
    { key: "dbc", name: "Meteora DBC", page: "#/dbc-claim", url: "/api/dbc/claim", body: (w) => ({ wallet: w, configs: B.store.get("dbcConfigs", []) }),
      rows: (r) => (r.pools || []).filter((p) => BigInt(p.quoteAmount || 0) > 0n).map((p) => ({ label: `$${p.symbol} (${p.role})`, mint: p.quote.mint, raw: p.quoteAmount, decimals: p.quote.decimals, unit: p.quote.symbol })) },
    { key: "meteora", name: "Meteora pools", page: "#/meteora-claim", url: "/api/meteora/positions", body: (w) => ({ wallet: w }),
      rows: (r) => (r.positions || []).filter((p) => p.readable).flatMap((p) => [
        BigInt(p.feeA || 0) > 0n && { label: `${p.symbolA || "?"}/${p.symbolB || "?"} pool`, mint: p.mintA, shown: p.feeAShown, unit: p.symbolA },
        BigInt(p.feeB || 0) > 0n && { label: `${p.symbolA || "?"}/${p.symbolB || "?"} pool`, mint: p.mintB, shown: p.feeBShown, unit: p.symbolB },
      ].filter(Boolean)) },
  ];

  B.tool({
    id: "fees", group: "Launch", title: "Unclaimed fees", desc: "Every fee a wallet can claim, on every launchpad", icon: "hand-coins", order: 5,
    render(root, arg) {
      if (!document.getElementById("fees-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `
        <h1 class="page-h">Unclaimed fees</h1>
        <p class="page-sub">Creator and trading fees waiting for a wallet on pump.fun, LaunchLab, Meteora DBC and Meteora pools, in one place. Paste any wallet, or connect yours.</p>
        <div class="tool-narrow"><form class="fe-form card"><input class="input" id="feW" placeholder="Wallet address" autocomplete="off" spellcheck="false" aria-label="Wallet address"><button class="btn" type="submit">${icon("search")}Check</button></form><div id="feOut"></div></div>`;
      const out = $("#feOut", root), input = $("#feW", root);
      $(".fe-form", root).onsubmit = (e) => { e.preventDefault(); look(input.value.trim()); };
      const start = (arg && decodeURIComponent(arg)) || window.wallet?.address || "";
      if (start) { input.value = start; look(start); }
      const onWallet = () => { if (!B.alive(root)) return window.removeEventListener("wallet", onWallet); if (!input.value && window.wallet?.address) { input.value = window.wallet.address; look(window.wallet.address); } };
      window.addEventListener("wallet", onWallet);

      async function look(w) {
        if (!ADDR.test(w)) { out.innerHTML = `<div class="notice err" style="margin-top:12px">${icon("circle-alert")}<div>Paste a Solana wallet address.</div></div>`; return; }
        history.replaceState(null, "", `#/fees/${w}`);
        out.innerHTML = `<div class="card fe-total">${B.skeleton(2)}</div>${PADS.map((p) => `<div class="card fe-pad" data-pad="${p.key}"><div class="fe-pad-h"><b>${esc(p.name)}</b><span class="muted">Checking…</span></div></div>`).join("")}`;
        await B.config().catch(() => {});
        // All four at once; each fills its own card as it answers.
        const results = await Promise.all(PADS.map(async (p) => {
          let rows = null, err = null;
          try { rows = p.rows(await B.post(p.url, p.body(w))); } catch (e) { err = e.message; }
          return { p, rows, err };
        }));
        if (!B.alive(root) || !location.hash.includes(w)) return;
        const mints = [...new Set(results.flatMap((r) => (r.rows || []).map((x) => x.mint)))];
        let prices = {};
        if (mints.length) try { prices = await (await fetch(`/api/prices?ids=${mints.join(",")}`)).json(); } catch {}
        let usd = 0, sol = 0, unpriced = 0;
        for (const { p, rows, err } of results) {
          const card = $(`[data-pad="${p.key}"]`, out);
          if (err) { card.innerHTML = `<div class="fe-pad-h"><b>${esc(p.name)}</b><span class="muted">Couldn't check</span></div><div class="fe-none">${esc(err)}</div>`; continue; }
          let padUsd = 0;
          const lines = rows.map((x) => {
            const amt = x.shown != null ? Number(x.shown) : Number(x.raw) / 10 ** x.decimals;
            const price = prices[x.mint]?.usd;
            if (x.mint === SOL_MINT) sol += amt;
            if (price && isFinite(amt)) padUsd += amt * price; else unpriced++;
            const text = x.shown != null ? `${x.shown} ${x.unit || ""}` : `${fmt.units(x.raw, x.decimals, 4)} ${x.unit || (x.mint === SOL_MINT ? "SOL" : "")}`;
            return `<div class="fe-row"><span>${esc(x.label)}</span><span class="muted">${esc(text.trim())}${price && isFinite(amt) ? ` · ${fmt.usd(amt * price)}` : ""}</span></div>`;
          });
          usd += padUsd;
          card.innerHTML = `<div class="fe-pad-h"><b>${esc(p.name)}</b>${rows.length ? `<a class="btn btn-sm" href="${p.page}">Claim</a>` : `<span class="muted">Nothing to claim</span>`}</div>${lines.join("")}`;
        }
        const found = results.some((r) => r.rows?.length);
        $(".fe-total", out).innerHTML = `<span class="label">Waiting to be claimed</span><div class="big">${found ? fmt.usd(usd) : "$0"}</div>
          <div class="kv"><span>Of it in SOL</span><span>${sol.toFixed(4)} SOL</span></div>
          <div class="kv"><span>Share this</span>${B.copyBtn(`${location.origin}/#/fees/${w}`, "Copy link")}</div>
          ${unpriced ? `<div class="note">${unpriced} amount${unpriced > 1 ? "s have" : " has"} no price and ${unpriced > 1 ? "aren't" : "isn't"} in the total.</div>` : ""}
          ${found && window.wallet?.address !== w ? `<div class="note">Only this wallet can claim. Connect it, then press Claim.</div>` : ""}`;
      }
    },
  });
})();
