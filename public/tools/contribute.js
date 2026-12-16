// Contribute & bounties: suggest a tool or fix (saved privately, POST /api/suggest) or build one and open a pull
// request; approved ideas earn 0.25 SOL, merged tools 1 SOL, paid by hand by the owner (scripts/bounties.mjs).
// The public board (GET /api/bounties) shows approved and paid bounties, never wallets.
(() => {
  const { $, esc, icon, post, toast, fmt } = B;
  const REPO = "https://github.com/FRZ14/edgekit-open";
  const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

  document.head.insertAdjacentHTML("beforeend", `<style>
    .ct-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
    @media (max-width:900px){.ct-grid{grid-template-columns:1fr}}
    .ct-grid h2{margin:0 0 6px;font-size:17px}
    .ct-grid .card>p{margin:0 0 14px;color:var(--muted);font-size:14px}
    .ct-steps{margin:0 0 14px;padding-left:20px;display:flex;flex-direction:column;gap:8px;font-size:14px;color:var(--soft)}
    .ct-steps code{font:12.5px var(--mono);background:var(--g1);padding:1px 5px;border-radius:5px}
    .ct-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}
    .ct-done{text-align:center;padding:18px 6px}
    .ct-links{display:flex;gap:8px;flex-wrap:wrap}
    .ct-rewards{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:0 0 16px}
    .ct-rw{padding:18px;border-radius:16px;background:var(--g1);box-shadow:inset 0 0 0 1px var(--line)}
    .ct-rw .amt{display:flex;align-items:baseline;gap:8px;font:700 34px/1 var(--sans);letter-spacing:-.03em;margin:8px 0 6px}
    .ct-rw .amt small{font-size:15px;font-weight:600;color:var(--soft);letter-spacing:0}
    .ct-rw.tool{background:linear-gradient(160deg,color-mix(in srgb,var(--brand) 22%,var(--g1)),var(--g1) 70%);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand) 40%,transparent)}
    .ct-rw p{margin:0;color:var(--soft);font-size:14px;line-height:1.5}
    .ct-rules{margin:0 0 20px;padding:14px 16px 14px 34px;border-radius:14px;background:var(--g1);font-size:13.5px;color:var(--soft);line-height:1.55}
    .ct-rules li{margin:3px 0}
    .ct-board{margin-top:22px}
    .ct-board-h{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:10px}
    .ct-b{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;padding:12px 14px;border-radius:12px;background:var(--g1);box-shadow:inset 0 0 0 1px var(--line);margin-bottom:8px}
    .ct-b .t{font-weight:600;font-size:14.5px}.ct-b .s{font-size:12.5px;color:var(--faint);margin-top:2px}
    .ct-tag{font:600 11.5px/1 var(--sans);text-transform:uppercase;letter-spacing:.03em;padding:6px 8px;border-radius:7px;background:var(--g2);color:var(--soft)}
    .ct-amt{text-align:right;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap}
    .ct-amt a,.ct-amt span{display:block;font-size:12px;font-weight:500;margin-top:2px}
    .ct-paid{color:var(--green)}
    @media (max-width:560px){.ct-rewards{grid-template-columns:1fr}.ct-rw .amt{font-size:30px}}
  </style>`);

  const sol = (l) => `${+(l / 1e9).toFixed(3)} SOL`;

  B.tool({
    id: "contribute", group: "Dev", title: "Bounties", icon: "gift", order: 1,
    desc: "Earn SOL: 0.25 per approved idea, 1 per merged tool",
    render: function render(root) {
      let kind = "tool";
      root.innerHTML = `<h1 class="page-h">Contribute and earn SOL</h1>
        <p class="page-sub">edgekit is free and open source, and it grows with its users. Send an idea or build a tool. If we use it, we pay you.</p>
        <div class="ct-rewards">
          <div class="ct-rw"><span class="label">${icon("lightbulb")} An idea</span><div class="amt">0.25 <small>SOL</small></div><p>For each idea we approve. Nothing to build: tell us a tool or fix edgekit should have.</p></div>
          <div class="ct-rw tool"><span class="label">${icon("github")} A tool you built</span><div class="amt">1 <small>SOL</small></div><p>For each tool we merge from a pull request on the open-source repo.</p></div>
        </div>
        <ol class="ct-rules">
          <li>We review every idea and pull request. We decide what's approved, and we pay by hand in SOL after approval.</li>
          <li>One bounty per idea or tool. Ideas we already have, already planned, or that someone sent first don't count.</li>
          <li>Leave a Solana wallet so we can pay you: in the form for ideas, in the pull request description for tools.</li>
        </ol>
        <div class="ct-grid">
          <div class="card" id="ctForm"><h2>Send an idea (0.25 SOL)</h2><p>No account needed. Ideas stay private with the team until approved; approved ones appear on the board below.</p>
            <form>
              <div class="field"><label>What is it?</label><div class="seg" id="ctKind"><button type="button" data-k="tool" class="on">New tool</button><button type="button" data-k="fix">Fix or change</button><button type="button" data-k="other">Other</button></div></div>
              <div class="field"><label for="ctTitle">Title</label><input class="input" id="ctTitle" maxlength="120" placeholder="e.g. Snipe a coin at launch" required></div>
              <div class="field"><label for="ctDetails">What should it do?</label><textarea class="input" id="ctDetails" maxlength="2000" style="min-height:120px" placeholder="Who is it for, what it does, and a site or tool that does something similar if you know one." required></textarea></div>
              <div class="field"><label for="ctWallet">Solana wallet for the bounty</label><input class="input" id="ctWallet" maxlength="50" placeholder="Your wallet address" autocomplete="off" spellcheck="false"></div>
              <div class="field"><label for="ctContact">Your X handle or Telegram (optional)</label><input class="input" id="ctContact" maxlength="100" placeholder="@you: shown on the board as credit if approved"></div>
              <input class="ct-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
              <button class="btn btn-wide" type="submit">${icon("send")}Send idea</button>
            </form></div>
          <div class="card"><h2>Build a tool (1 SOL)</h2><p>Know some JavaScript? Every tool on edgekit is one file. Add yours and open a pull request. If it's good and safe, it goes live on edgekit.app with your name on it.</p>
            <ol class="ct-steps">
              <li>Fork <a href="${REPO}" target="_blank" rel="noopener">FRZ14/edgekit-open</a> on GitHub.</li>
              <li>Copy a simple tool in <code>public/tools/</code> and make it yours. Server code goes in <code>src/</code>.</li>
              <li>Run <code>npm test</code> and try it locally with <code>npx wrangler dev</code>.</li>
              <li>Open a pull request that says what it does, how you tested it, and your <b>Solana wallet</b> for the bounty.</li>
            </ol>
            <p>Rules: tools never hold anyone's keys or coins, users sign every transaction themselves, and no tracking. The full guide is in CONTRIBUTING.md.</p>
            <div class="ct-links"><a class="btn" href="${REPO}/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener">${icon("github")}Read the guide</a><a class="btn btn-ghost" href="${REPO}/pulls" target="_blank" rel="noopener">Open pull requests</a></div></div>
        </div>
        <section class="ct-board"><div class="ct-board-h"><h2 class="sec-h" style="margin:0">Bounty board</h2><span class="muted" id="ctPaid"></span></div><div id="ctBoard"><div class="skel" style="height:56px;border-radius:12px"></div></div></section>`;
      const box = $("#ctForm", root), form = $("form", box);
      $("#ctKind", root).onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; kind = b.dataset.k; $("#ctKind", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const wallet = $("#ctWallet", form).value.trim();
        if (wallet && !MINT.test(wallet)) return toast("That doesn't look like a Solana wallet address.", "err");
        const btn = $("button[type=submit]", form); btn.disabled = true;
        try {
          await post("/api/suggest", { kind, title: $("#ctTitle", form).value, details: $("#ctDetails", form).value, contact: $("#ctContact", form).value, wallet, website: form.website.value });
          box.innerHTML = `<div class="ct-done"><h2>Thanks, got it.</h2><p>Your idea went to the team.${wallet ? " If it's approved, 0.25 SOL goes to your wallet." : " Without a wallet we can't pay a bounty, so send it again with one if you'd like to earn."}</p><button class="btn btn-ghost btn-sm" type="button" id="ctMore">Send another</button></div>`;
          $("#ctMore", box).onclick = () => render(root);
        } catch (err) { toast(err.message, "err"); btn.disabled = false; }
      };
      board(root);
    },
  });

  async function board(root) {
    const el = $("#ctBoard", root);
    let r;
    try { r = await B.api("/api/bounties"); } catch (e) { if (B.alive(root)) el.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    if (!B.alive(root)) return;
    if (r.paidLamports) $("#ctPaid", root).textContent = `${sol(r.paidLamports)} paid so far`;
    if (!r.bounties.length) { el.innerHTML = `<p class="muted" style="margin:0">No approved bounties yet. Be the first.</p>`; return; }
    el.innerHTML = r.bounties.map((b) => `<div class="ct-b"><span class="ct-tag">${b.kind === "pr" ? "Tool" : "Idea"}</span>
      <div style="min-width:0"><div class="t">${b.link ? `<a href="${esc(b.link)}" target="_blank" rel="noopener nofollow">${esc(b.title)}</a>` : esc(b.title)}</div><div class="s">${b.credit ? `by ${esc(b.credit)} · ` : ""}${esc(fmt.ago(new Date(b.created).toISOString()))} ago</div></div>
      <div class="ct-amt">${sol(b.reward_lamports)}${b.status === "paid" ? (b.paid_tx ? `<a class="ct-paid" href="https://solscan.io/tx/${esc(b.paid_tx)}" target="_blank" rel="noopener nofollow">Paid ↗</a>` : `<span class="ct-paid">Paid</span>`) : `<span class="muted">Approved</span>`}</div></div>`).join("");
  }
})();
