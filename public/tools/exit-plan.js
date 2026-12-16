// Take-profit planner: how much to sell to get your cost back, and what each planned sell locks in.
// Maths on the numbers typed in, all in the browser. No targets or predictions.
(() => {
  // ---------- pure maths (test/exit-plan.test.js loads this file too) ----------
  // cost: what went in, fees included. worth: what the bag shows now, before selling costs. off: fee + slippage in %.
  // → share of the bag to sell now to get cost back (null when selling all of it isn't enough).
  function initialBack({ cost, worth, off = 0 }) {
    if (!(cost > 0) || !(worth > 0) || off < 0 || off >= 100) return null;
    const all = worth * (1 - off / 100), pct = (cost / all) * 100;
    return { all, pct: pct <= 100 ? pct : null, short: all < cost ? cost - all : 0 };
  }
  // steps [{x, pct}]: at x times your cost, sell pct % of the whole bag. Sorted by x. null if a step is invalid or
  // the percents pass 100. locked = banked - cost: your result even if what's left goes to zero.
  function plan({ cost, off = 0, steps }) {
    if (!(cost > 0) || off < 0 || off >= 100 || !steps.length || steps.some((s) => !(s.x > 0) || !(s.pct > 0))) return null;
    const sum = steps.reduce((t, s) => t + s.pct, 0);
    if (sum > 100 + 1e-9) return null;
    let banked = 0, left = 100;
    const rows = [...steps].sort((a, b) => a.x - b.x).map((s) => {
      const got = cost * s.x * (s.pct / 100) * (1 - off / 100);
      banked += got; left = Math.max(0, left - s.pct);
      return { ...s, got, banked, left, locked: banked - cost };
    });
    return { rows, banked, left, locked: banked - cost, paidAt: rows.find((r) => r.locked >= 0)?.x ?? null };
  }
  if (typeof module !== "undefined") module.exports = { initialBack, plan };
  if (typeof window === "undefined" || !window.B) return;

  const { $, esc, icon } = B;
  const CSS = `<style id="ep-css">
    .ep-two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
    .ep-seg{margin-bottom:14px}.ep-chips{margin-bottom:12px}
    .ep-step{display:grid;grid-template-columns:1fr 1fr 36px;gap:8px;margin-bottom:8px;align-items:center}
    .ep-h{color:var(--faint);font-size:12.5px;margin-bottom:4px}
    .ep-line{padding:10px 0;border-bottom:1px solid var(--line)}.ep-line:last-child{border-bottom:0}
    .ep-l1{display:flex;justify-content:space-between;gap:10px;font-weight:500}
    .ep-l2{display:flex;justify-content:space-between;gap:10px;margin-top:3px;font-size:13px;color:var(--soft)}
    #epNow .big,#epPlan .big{margin-top:2px}
  </style>`;
  const PRESETS = [["Half at 2x", [[2, 50]]], ["2x, 5x, 10x", [[2, 50], [5, 25], [10, 15]]], ["Four equal sells", [[2, 25], [3, 25], [5, 25], [10, 25]]]];
  const num = (v) => { const t = String(v).trim().replace(/,/g, ""); return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null; };

  B.tool({
    id: "exit-plan", group: "Calculators", title: "Take-profit planner", desc: "Get your cost back, then see what each sell locks in", icon: "target", order: 15,
    render(root) {
      if (!document.getElementById("ep-css")) document.head.insertAdjacentHTML("beforeend", CSS);
      let unit = "SOL", steps = PRESETS[1][1].map(([x, pct]) => ({ x: String(x), pct: String(pct) }));
      root.innerHTML = `<div class="tool-narrow"><h1 class="page-h">Take-profit planner</h1>
        <p class="page-sub">See how much to sell to get your cost back, then plan the rest. This is maths on your own numbers, not a prediction.</p>
        <div class="card"><div class="seg ep-seg" id="epUnit"><button type="button" class="on" data-u="SOL">SOL</button><button type="button" data-u="USD">USD</button></div>
          <div class="ep-two"><div class="field"><label for="epCost">You put in</label><input class="input num" id="epCost" inputmode="decimal" autocomplete="off" placeholder="1"></div>
          <div class="field"><label for="epWorth">Worth now</label><input class="input num" id="epWorth" inputmode="decimal" autocomplete="off" placeholder="2.6"></div></div>
          <div class="field"><label for="epOff">Fee and slippage per sell (%)</label><input class="input num" id="epOff" inputmode="decimal" autocomplete="off" value="2.25"></div>
          <div class="sep"></div><div id="epNow"></div></div>
        <div class="card"><div class="card-h"><h3>Your plan</h3></div>
          <div class="chips ep-chips">${PRESETS.map(([t], i) => `<button type="button" class="chip" data-p="${i}">${esc(t)}</button>`).join("")}</div>
          <div class="ep-step ep-h"><span>When it's up (x)</span><span>Sell (% of the bag)</span><span></span></div><div id="epSteps"></div>
          <button type="button" class="btn btn-ghost btn-sm" id="epAdd">${icon("plus")}Add a step</button>
          <div class="sep"></div><div id="epPlan"></div></div>
        <p class="note" style="margin-top:12px">A plan only works if the pool can take the sale. <a href="#/can-sell">Can I sell?</a> shows how much a coin can absorb.</p></div>`;
      const n = (v) => Number(v).toLocaleString("en-US", { maximumFractionDigits: unit === "USD" ? 2 : 4 });
      const money = (v) => { const a = n(Math.abs(v)), s = v < 0 && a !== "0" ? "-" : ""; return unit === "USD" ? `${s}$${a}` : `${s}${a} SOL`; };
      const signed = (v) => `<span class="num ${v >= 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${money(v)}</span>`;
      const hint = (t) => `<p class="muted" style="margin:0">${esc(t)}</p>`;
      const warn = (t) => `<div class="notice warn">${icon("circle-alert")}<div>${esc(t)}</div></div>`;

      function calc() {
        const cost = num($("#epCost", root).value), worth = num($("#epWorth", root).value), off = num($("#epOff", root).value || "0");
        const now = $("#epNow", root), out = $("#epPlan", root);
        if (off == null || off >= 100) { now.innerHTML = warn("Fee and slippage must be a number under 100."); out.innerHTML = ""; return; }
        const r = initialBack({ cost, worth, off });
        now.innerHTML = !r ? hint("Enter what you put in and what it's worth now.")
          : r.pct == null ? `<span class="label">Cost back now</span><div class="big down">Not yet</div><p class="muted" style="margin:4px 0 0">Selling all of it now returns about ${money(r.all)}, which is ${money(r.short)} less than you put in.</p>`
          : `<span class="label">Sell now to get your cost back</span><div class="big">${n(Math.ceil(r.pct * 10) / 10)}%</div><p class="muted" style="margin:4px 0 0">That returns your ${money(cost)}. You keep ${n(Math.floor((100 - r.pct) * 10) / 10)}% of the bag.</p>`;
        if (!(cost > 0)) { out.innerHTML = hint("Enter what you put in to see the plan."); return; }
        const list = steps.map((s) => ({ x: num(s.x), pct: num(s.pct) }));
        if (list.reduce((t, s) => t + (s.pct || 0), 0) > 100 + 1e-9) { out.innerHTML = warn("These sells add up to more than 100% of the bag."); return; }
        const p = plan({ cost, off, steps: list });
        if (!p) { out.innerHTML = hint("Fill in every step with a number above zero."); return; }
        out.innerHTML = `<span class="label">Locked in if every step fills</span><div class="big">${signed(p.locked)}</div>
          <p class="muted" style="margin:4px 0 10px">${p.paidAt ? `Your cost is back at the ${n(p.paidAt)}x step.` : "These steps don't return your full cost."} ${p.left > 0 ? `${n(p.left)}% of the bag is left.` : "Nothing is left after the last step."}</p>
          ${p.rows.map((s) => `<div class="ep-line"><div class="ep-l1"><span>At ${n(s.x)}x, sell ${n(s.pct)}%</span><span class="num">+${money(s.got)}</span></div><div class="ep-l2"><span>If the rest goes to zero</span>${signed(s.locked)}</div></div>`).join("")}`;
      }
      function paintSteps() {
        $("#epSteps", root).innerHTML = steps.map((s, i) => `<div class="ep-step"><input class="input num" inputmode="decimal" data-i="${i}" data-k="x" value="${esc(s.x)}" aria-label="Step ${i + 1}: times your cost"><input class="input num" inputmode="decimal" data-i="${i}" data-k="pct" value="${esc(s.pct)}" aria-label="Step ${i + 1}: percent of the bag"><button type="button" class="icon-btn" data-x="${i}" aria-label="Remove step ${i + 1}" ${steps.length === 1 ? "disabled" : ""}>${icon("x")}</button></div>`).join("");
        $("#epSteps", root).querySelectorAll("[data-x]").forEach((b) => (b.onclick = () => { steps.splice(+b.dataset.x, 1); paintSteps(); }));
        $("#epAdd", root).hidden = steps.length >= 8;
        calc();
      }
      root.oninput = (e) => { const t = e.target; if (t.dataset.k) steps[+t.dataset.i][t.dataset.k] = t.value; calc(); };
      root.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => { steps = PRESETS[+b.dataset.p][1].map(([x, pct]) => ({ x: String(x), pct: String(pct) })); paintSteps(); }));
      $("#epAdd", root).onclick = () => { steps.push({ x: "", pct: "" }); paintSteps(); };
      $("#epUnit", root).querySelectorAll("button").forEach((b) => (b.onclick = () => { unit = b.dataset.u; $("#epUnit", root).querySelectorAll("button").forEach((y) => y.classList.toggle("on", y === b)); calc(); }));
      paintSteps();
    },
  });
})();
