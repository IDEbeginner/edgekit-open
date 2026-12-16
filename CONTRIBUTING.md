# Contributing to edgekit

edgekit is every Solana tool in one place, free and open source. You can add a tool, fix one, or suggest one.

Not a developer? Suggest a tool at https://edgekit.app/#/contribute. No account needed.

## Add a tool

Every tool is one file in `public/tools/`. It registers itself with `B.tool({ id, group, title, desc, icon, order, render(root) { ... } })` and shows up in the menu, the search and the home page.

1. Fork this repo and clone it.
2. `npm install`
3. Copy a small tool to start from (for example `public/tools/calc.js`) and add a `<script>` line for your file in `public/index.html`.
4. If the tool needs a server route, add it under `src/` and wire it in `src/index.js`.
5. `npm test` must pass. Add a test in `test/` for any new server logic.
6. Run it locally with `npx wrangler dev` and check it at desktop width and at 375px (phone).
7. Open a pull request using the template.

## Rules every tool follows

- **Non-custodial.** A tool never asks for, stores or sends a private key or seed phrase. Anything that moves funds returns an unsigned transaction that the user signs in their own wallet.
- **No surprise fees.** Don't add a fee, referral or payout address of your own.
- **No tracking.** No analytics, pixels or third-party scripts.
- **Honest copy.** No promises of returns or prices. Say what the tool does and what it doesn't.
- **Small and readable.** Plain JavaScript, no new dependencies unless there's no other way.

## What happens next

The maintainer reads every pull request. Tools that are useful and safe get merged and go live on https://edgekit.app with credit to you. Anything that moves money gets an extra review before it ships, so it can take longer.

## Bounties

Each tool we merge earns **1 SOL**. Put your Solana wallet in the pull request description. Ideas sent on https://edgekit.app/#/contribute earn 0.25 SOL each if approved. The maintainer decides what's approved, pays by hand in SOL after approval, and pays one bounty per tool or idea; tools that copy one we already have or that someone sent first don't count. Approved and paid bounties are listed on the bounty board on that page.

Questions: @FRZ_crypto on X.
