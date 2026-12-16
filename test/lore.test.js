// Lore check: the pure parts (link sorting, website guard, model reply parsing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { socials, safeSite, parseLore, stripTags } from "../src/lore.js";

test("socials: a tweet link, a profile, a community and telegram/website are told apart", () => {
  assert.deepEqual(socials({ twitter: "https://x.com/kuantkid/status/2133041621092516196" }).map((l) => l.kind), ["tweet"]);
  assert.equal(socials({ twitter: "https://twitter.com/edgekit" })[0].kind, "x");
  assert.equal(socials({ twitter: "https://x.com/i/communities/1234567" })[0].kind, "x-community");
  assert.deepEqual(socials({ telegram: "https://t.me/a", website: "https://a.xyz" }).map((l) => l.kind), ["telegram", "website"]);
  assert.equal(socials({ website: "https://x.com/a/status/123456789" })[0].kind, "tweet");
});

test("safeSite: public http(s) only; no localhost, IPs, internal names or credentials", () => {
  assert.ok(safeSite("https://www.jellyjelly.com/"));
  for (const u of ["http://localhost:8787", "http://127.0.0.1/", "http://10.0.0.1", "http://[::1]/", "file:///etc/passwd", "https://user:pw@a.com", "http://intranet", "https://a.internal/", "https://x.com/a"]) assert.equal(safeSite(u), null, u);
});

test("parseLore: JSON (with or without fences) is read; junk origin falls back; empty is null", () => {
  const r = parseLore('```json\n{"oneLine":"A seal","story":"Boto the seal.","origin":"tweet","missing":["no site"]}\n```');
  assert.equal(r.story, "Boto the seal.");
  assert.equal(r.origin, "tweet");
  assert.deepEqual(r.missing, ["no site"]);
  assert.equal(parseLore('{"story":"x","origin":"made-up"}').origin, "unknown");
  assert.equal(parseLore(""), null);
  assert.equal(parseLore("plain words").story, "plain words");
});

test("stripTags drops scripts and styles and keeps text", () => {
  assert.equal(stripTags("<style>a{}</style><p>Hello &amp; <b>bye</b></p><script>x()</script>"), "Hello & bye");
});
