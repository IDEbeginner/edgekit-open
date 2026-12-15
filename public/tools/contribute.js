// Contribute: suggest a tool or a fix (saved privately, POST /api/suggest), or build one and open a pull request
// on the public repo. The owner reviews both.
(() => {
  const { $, esc, icon, post, toast } = B;
  const REPO = "https://github.com/FRZ14/edgekit-open";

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
  </style>`);

  B.tool({
    id: "contribute", group: "Dev", title: "Contribute", icon: "sparkles", order: 1,
    desc: "Suggest a tool or a fix, or build one and send a pull request",
    render: function render(root) {
      let kind = "tool";
      root.innerHTML = `<h1 class="page-h">Contribute to edgekit</h1>
        <p class="page-sub">edgekit is free and open source, and it grows with its users. Tell us what to build next, or build it yourself and send it in. Every idea and pull request gets read.</p>
        <div class="ct-grid">
          <div class="card" id="ctForm"><h2>Suggest a tool or a fix</h2><p>No account needed. Suggestions are private and go straight to the team.</p>
            <form>
              <div class="field"><label>What is it?</label><div class="seg" id="ctKind"><button type="button" data-k="tool" class="on">New tool</button><button type="button" data-k="fix">Fix or change</button><button type="button" data-k="other">Other</button></div></div>
              <div class="field"><label for="ctTitle">Title</label><input class="input" id="ctTitle" maxlength="120" placeholder="e.g. Snipe a coin at launch" required></div>
              <div class="field"><label for="ctDetails">What should it do?</label><textarea class="input" id="ctDetails" maxlength="2000" style="min-height:120px" placeholder="Who is it for, what it does, and a site or tool that does something similar if you know one." required></textarea></div>
              <div class="field"><label for="ctContact">Your X handle or Telegram (optional)</label><input class="input" id="ctContact" maxlength="100" placeholder="@you, so we can credit you or ask a question"></div>
              <input class="ct-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
              <button class="btn btn-wide" type="submit">${icon("send")}Send suggestion</button>
            </form></div>
          <div class="card"><h2>Build it yourself</h2><p>Know some JavaScript? Every tool on edgekit is one file. Add yours and open a pull request. If it's good and safe, it goes live on edgekit.app with your name on it.</p>
            <ol class="ct-steps">
              <li>Fork <a href="${REPO}" target="_blank" rel="noopener">FRZ14/edgekit-open</a> on GitHub.</li>
              <li>Copy a simple tool in <code>public/tools/</code> and make it yours. Server code goes in <code>src/</code>.</li>
              <li>Run <code>npm test</code> and try it locally with <code>npx wrangler dev</code>.</li>
              <li>Open a pull request that says what it does and how you tested it.</li>
            </ol>
            <p>Rules: tools never hold anyone's keys or coins, users sign every transaction themselves, and no tracking. The full guide is in CONTRIBUTING.md.</p>
            <div class="ct-links"><a class="btn" href="${REPO}/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener">${icon("github")}Read the guide</a><a class="btn btn-ghost" href="${REPO}/pulls" target="_blank" rel="noopener">Open pull requests</a></div></div>
        </div>`;
      const box = $("#ctForm", root), form = $("form", box);
      $("#ctKind", root).onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; kind = b.dataset.k; $("#ctKind", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = $("button[type=submit]", form); btn.disabled = true;
        try {
          await post("/api/suggest", { kind, title: $("#ctTitle", form).value, details: $("#ctDetails", form).value, contact: $("#ctContact", form).value, website: form.website.value });
          box.innerHTML = `<div class="ct-done"><h2>Thanks, got it.</h2><p>Your suggestion went to the team.</p><button class="btn btn-ghost btn-sm" type="button" id="ctMore">Send another</button></div>`;
          $("#ctMore", box).onclick = () => render(root);
        } catch (err) { toast(err.message, "err"); btn.disabled = false; }
      };
    },
  });
})();
