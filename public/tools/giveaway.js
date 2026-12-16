// Fair giveaway: pick winners anyone can check. The entry list is frozen and hashed, a future Solana block is named, and
// that block's hash decides the draw. Same list + same block = same winners, in any browser. Nothing is stored on the server.
(() => {
  // ---------- pure draw (test/giveaway.test.js loads this file too) ----------
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  // [[address, weight]] → one entry per address, sorted, so the order someone pasted them in can't matter.
  const tidy = (entries) => { const m = new Map(); for (const [o, w] of entries) if (BigInt(w) > 0n && !m.has(o)) m.set(o, String(w)); return [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)); };
  // Every setting that changes the result is part of the hash: rules can't move after it's published.
  const lockHash = (d) => sha(["edgekit-draw-v1", `mode=${d.mode}`, `winners=${d.winners}`, `slot=${d.slot}`, ...d.entries.map(([o, w]) => `${o},${d.mode === "equal" ? "1" : w}`)].join("\n"));
  // Winner i: SHA-256("lockHash:blockhash:i") as a number, modulo the total weight still in. A winner leaves the list.
  // 256 bits against weights under 2^90: the modulo tilt is far below one in 2^160.
  async function pick(hash, blockhash, d) {
    const left = d.entries.map(([o, w]) => [o, d.mode === "equal" ? 1n : BigInt(w)]), out = [];
    let total = left.reduce((s, e) => s + e[1], 0n);
    for (let i = 0; i < d.winners && left.length; i++) {
      let n = BigInt("0x" + (await sha(`${hash}:${blockhash}:${i}`))) % total, k = 0;
      while (n >= left[k][1]) n -= left[k++][1];
      out.push(left[k][0]); total -= left[k][1]; left.splice(k, 1);
    }
    return out;
  }
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, MAX = 20_000;
  // A draw file someone else made: rebuild it from checked parts, or throw.
  function parse(text) {
    let j; try { j = JSON.parse(text); } catch { throw new Error("That isn't a draw file from this page."); }
    if (j?.kind !== "edgekit-draw-v1" || !["equal", "weighted"].includes(j.mode) || !Array.isArray(j.entries) || !Number.isSafeInteger(j.slot) || j.slot < 1 || !Number.isInteger(j.winners)) throw new Error("That isn't a draw file from this page.");
    if (j.entries.length > MAX || !j.entries.every((e) => Array.isArray(e) && ADDR.test(e[0]) && /^\d{1,30}$/.test(String(e[1])))) throw new Error("The entry list in that file can't be read.");
    const entries = tidy(j.entries);
    if (j.winners < 1 || j.winners > 100 || j.winners >= entries.length) throw new Error("The number of winners in that file doesn't fit its list.");
    return { mode: j.mode, winners: j.winners, slot: j.slot, entries };
  }
  const file = (d, hash) => JSON.stringify({ kind: "edgekit-draw-v1", hash, mode: d.mode, winners: d.winners, slot: d.slot, entries: d.entries });
  if (typeof module !== "undefined") module.exports = { tidy, lockHash, pick, parse, file, sha };
  if (typeof window === "undefined" || !window.B) return;

  const { $, esc, icon, fmt, api, alive, skeleton, copyBtn } = B;
  const CSS = `<style id="gw-css">
    .gw-tabs{margin-bottom:14px}#gwBody{display:flex;flex-direction:column;gap:14px}#gwBody .card+.card{margin-top:0}
    .gw-two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}.gw-post{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.55 var(--mono);background:var(--g1);border-radius:10px;padding:12px;margin:0 0 12px}
    .gw-acts{display:flex;flex-wrap:wrap;gap:8px}.gw-rows .row{cursor:default}.gw-hash{overflow-wrap:anywhere;font:12.5px/1.5 var(--mono);color:var(--soft)}
    @media (max-width:420px){.gw-two{grid-template-columns:1fr}}
  </style>`;
  const notice = (kind, t) => `<div class="notice ${kind}">${icon(kind === "ok" ? "check" : "circle-alert")}<div>${esc(t)}</div></div>`;
  const save = (name, text, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const SLOT_S = 0.4; // about; only used to say roughly when
  const N = (n) => n.toLocaleString("en-US");

  B.tool({
    id: "giveaway", group: "Data", title: "Fair giveaway", desc: "Pick random winners from a coin's holders or a list, in a way anyone can check", icon: "gift", order: 22,
    render(root, arg) {
      if (!document.getElementById("gw-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Fair giveaway</h1>
        <p class="page-sub">Lock your list, name a future Solana block, and let that block pick the winners. Anyone with the draw file gets the same result.</p>
        <div class="seg gw-tabs"><button type="button" class="on" data-t="new">New draw</button><button type="button" data-t="open">Open or check a draw</button></div><div id="gwBody"></div></div>`;
      const body = $("#gwBody", root);
      let view = 0; // a newer view stops an older one's polling
      const tab = (t) => { root.querySelectorAll("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === t)); view++; t === "new" ? setup() : opener(); };
      root.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => tab(b.dataset.t)));
      tab("new");

      function setup() {
        const st = { from: "holders", mode: "equal", wait: "300" };
        const seg = (k, opts) => `<div class="seg" data-seg="${k}">${opts.map(([v, t]) => `<button type="button" data-v="${v}" class="${st[k] === v ? "on" : ""}">${t}</button>`).join("")}</div>`;
        body.innerHTML = `<div class="card">
          <div class="field"><label>Who can win</label>${seg("from", [["holders", "A coin's holders"], ["list", "My own list"]])}</div>
          <div data-for="holders"><div class="field"><label for="gwMint">Coin address</label><input class="input mono" id="gwMint" placeholder="Paste a contract address" autocomplete="off" spellcheck="false" value="${ADDR.test(arg || "") ? esc(arg) : ""}"></div>
            <div class="field"><label for="gwMin">Hold at least (coins)</label><input class="input num" id="gwMin" inputmode="decimal" value="1" autocomplete="off"></div>
            <div class="field"><label>Odds</label>${seg("mode", [["equal", "Same for everyone"], ["weighted", "More coins, more chance"]])}</div></div>
          <div data-for="list" hidden><div class="field"><label for="gwList">Wallets, one per line</label><textarea class="input mono" id="gwList" style="min-height:130px" spellcheck="false"></textarea></div></div>
          <div class="field"><label for="gwSkip">Leave out these wallets (optional)</label><textarea class="input mono" id="gwSkip" style="min-height:60px" placeholder="Team wallets, one per line" spellcheck="false"></textarea></div>
          <div class="gw-two"><div class="field"><label for="gwN">Winners (up to 100)</label><input class="input num" id="gwN" inputmode="numeric" value="3" autocomplete="off"></div>
            <div class="field"><label>Draw in about</label>${seg("wait", [["300", "2 min"], ["1500", "10 min"], ["9000", "1 hour"]])}</div></div>
          <button class="btn btn-wide" id="gwLock">${icon("lock")}Lock the draw</button><div id="gwMsg"></div></div>`;
        body.querySelectorAll("[data-seg]").forEach((g) => g.querySelectorAll("button").forEach((b) => (b.onclick = () => {
          st[g.dataset.seg] = b.dataset.v; g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
          body.querySelectorAll("[data-for]").forEach((x) => (x.hidden = x.dataset.for !== st.from));
        })));
        const say = (t, kind = "warn") => (($("#gwMsg", body) || {}).innerHTML = `<div style="margin-top:12px">${notice(kind, t)}</div>`);
        const lines = (v) => v.split(/[\s,;]+/).filter(Boolean);
        $("#gwLock", body).onclick = (ev) => B.busy(ev.currentTarget, async (step) => {
          const me = view, n = Number($("#gwN", body).value), skip = new Set(lines($("#gwSkip", body).value));
          $("#gwMsg", body).innerHTML = "";
          if (!Number.isInteger(n) || n < 1 || n > 100) return say("Pick between 1 and 100 winners.");
          const badSkip = [...skip].find((a) => !ADDR.test(a)); if (badSkip) return say(`"${badSkip.slice(0, 50)}" isn't a wallet address.`);
          try {
            let entries, capped = false;
            if (st.from === "list") {
              const l = lines($("#gwList", body).value), bad = l.find((a) => !ADDR.test(a));
              if (bad) return say(`"${bad.slice(0, 50)}" isn't a wallet address.`);
              entries = l.map((a) => [a, "1"]);
            } else {
              const mint = $("#gwMint", body).value.trim(); if (!ADDR.test(mint)) return say("Paste the coin's address.");
              const least = $("#gwMin", body).value;
              step("Reading holders…");
              const s = await api(`/api/data/holders?mint=${mint}`);
              const min = B.toRaw(least, s.decimals); if (!min) return say("Enter the least someone must hold, above zero.");
              capped = s.capped;
              entries = s.holders.filter((h) => !h.label && BigInt(h.amount) >= BigInt(min)).map((h) => [h.owner, h.amount]); // pools and programs can't win
            }
            const d = { mode: st.from === "list" ? "equal" : st.mode, winners: n, entries: tidy(entries.filter(([a]) => !skip.has(a))) };
            if (d.entries.length > MAX) return say(`Up to ${N(MAX)} entries.`);
            if (d.entries.length <= n) return say(`Only ${N(d.entries.length)} wallet${d.entries.length === 1 ? "" : "s"} can win. You need more than the number of winners.`);
            step("Naming a block…");
            d.slot = (await api("/api/draw")).slot + Number(st.wait);
            const hash = await lockHash(d);
            if (alive(root) && me === view) locked(d, hash, { capped, fresh: true });
          } catch (e) { if (alive(root) && me === view) say(e.message, "err"); }
        });
      }

      function opener() {
        body.innerHTML = `<div class="card"><p class="muted" style="margin:0 0 12px">Choose the draw file. The winners are worked out again from scratch in your browser.</p>
          <label class="btn btn-wide">${icon("upload")}Choose draw file<input type="file" accept=".json,application/json" hidden></label><div id="gwMsg"></div></div>`;
        $("input", body).onchange = async (e) => {
          const f = e.target.files[0]; if (!f) return;
          try {
            if (f.size > 4_000_000) throw new Error("That file is too big to be a draw file.");
            const text = await f.text(), d = parse(text), hash = await lockHash(d);
            if (alive(root)) locked(d, hash, { claimed: JSON.parse(text).hash });
          } catch (err) { $("#gwMsg", body).innerHTML = `<div style="margin-top:12px">${notice("warn", err.message)}</div>`; }
        };
      }

      function locked(d, hash, { capped, fresh, claimed } = {}) {
        const me = ++view, post = `Giveaway locked.\n${N(d.entries.length)} wallets, ${d.winners} winner${d.winners === 1 ? "" : "s"}, ${d.mode === "equal" ? "same odds for everyone" : "odds by coins held"}.\nDrawn by the first Solana block from slot ${d.slot}.\nList fingerprint: ${hash}`;
        body.innerHTML = `${claimed && claimed !== hash ? notice("err", "This file was changed after it was made: its list doesn't match its own fingerprint.") : ""}
          ${capped ? notice("warn", "This coin has more than 20,000 token accounts. Only the first 20,000 were read, so some holders can't win.") : ""}
          <div class="card" id="gwRes"></div>
          <div class="card"><div class="card-h"><h3>${fresh ? "Post this before the draw" : "What was locked"}</h3></div><pre class="gw-post">${esc(post)}</pre>
            <div class="gw-acts"><button class="btn btn-sm" data-copy="${esc(post)}">${icon("copy")}Copy</button><button class="btn btn-ghost btn-sm" id="gwSave">${icon("download")}Save draw file</button></div>
            <p class="note" style="margin:12px 0 0">${fresh ? "Save the draw file now: it holds the list, and nothing is kept here. Share it so people can check. The draw only proves something if the fingerprint was public before the block existed." : "Compare the fingerprint with the one posted before the draw. If it wasn't posted in advance, this result proves nothing: the list could have been picked to fit."}</p></div>`;
        $("#gwSave", body).onclick = () => save(`giveaway-${d.slot}.json`, file(d, hash), "application/json");
        poll(d, hash, me);
      }

      async function poll(d, hash, me) {
        const live = () => alive(root) && me === view;
        while (live()) {
          let r;
          try { r = await api(`/api/draw?slot=${d.slot}`); }
          catch (e) { if (live()) { $("#gwRes", body).innerHTML = `${notice("err", e.message)}<button class="btn btn-ghost btn-sm" style="margin-top:10px" id="gwRetry">Try again</button>`; $("#gwRetry", body).onclick = () => { $("#gwRes", body).innerHTML = skeleton(1); poll(d, hash, me); }; } return; }
          if (!live()) return;
          if (!r.pending) { const w = await pick(hash, r.blockhash, d); if (live()) result(d, r, w); return; }
          const s = Math.max(5, Math.round((d.slot - r.now) * SLOT_S));
          $("#gwRes", body).innerHTML = `<span class="label">Waiting for slot ${N(d.slot)}</span><div class="big">about ${s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`}</div><p class="muted" style="margin:4px 0 0">The winners appear here by themselves. You can also close this page and open the draw file later.</p>`;
          await B.wait(Math.min(30_000, Math.max(5_000, s * 500)));
        }
      }
      function result(d, r, w) {
        $("#gwRes", body).innerHTML = `<span class="label">${w.length === 1 ? "The winner" : `${w.length} winners`}</span>
          <div class="rows gw-rows">${w.map((a, i) => `<div class="row"><span class="dim num" style="width:24px">${i + 1}</span><div class="row-main"><div class="row-name">${copyBtn(a)}</div></div></div>`).join("")}</div>
          <div class="kv"><span>Block</span><a class="num" href="https://solscan.io/block/${r.block}" target="_blank" rel="noopener">${N(r.block)}</a></div>
          ${r.time ? `<div class="kv"><span>Time</span><span class="num">${new Date(r.time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</span></div>` : ""}
          <div class="gw-hash" style="margin:8px 0 12px">Blockhash ${esc(r.blockhash)}</div>
          <div class="gw-acts"><button class="btn btn-sm" data-copy="${esc(w.join("\n"))}">${icon("copy")}Copy winners</button><button class="btn btn-ghost btn-sm" id="gwPay">${icon("send")}Pay them with Multisend</button></div>
          <p class="note" style="margin:12px 0 0">The validator that makes the block has a small say in its hash, so don't use this for prizes big enough to make cheating worth it.</p>`;
        $("#gwPay", body).onclick = () => { B.store.set("multisendPrefill", { mint: "SOL", text: w.join("\n"), at: Date.now() }); location.hash = "#/multisend"; };
      }
    },
  });
})();
