// Invariants of the API Host / Origin gate (DNS rebinding and cross-site requests).
import assert from "node:assert/strict";
import test from "node:test";
import { isIP } from "node:net";
import fc from "fast-check";
import { createJiti } from "jiti";

const { isApiRequestHostAllowed, isApiRequestOriginAllowed } =
  await createJiti(import.meta.url).import("./request-security.ts");

const label = fc.string({ unit: fc.constantFrom(..."abclo0129-"), minLength: 1, maxLength: 8 });
const hostname = fc.oneof(
  fc.array(label, { minLength: 1, maxLength: 4 }).map((l) => l.join(".")),
  fc.constantFrom("localhost", "LOCALHOST.", "evil.localhost", "localhost.evil.com", "127.0.0.1", "127.0.0.1.nip.io",
    "[::1]", "0x7f.0.0.1", "2130706433", "127.1", "0.0.0.0", "192.168.1.2", "attacker.com", "piweb.example"),
);
const port = fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined });
const authority = fc.tuple(hostname, port).map(([h, p]) => (p ? `${h}:${p}` : h));

function request(headers) {
  return new Request("http://127.0.0.1:30141/api/sessions", { headers });
}

function expectedHostAllowed(host, configured) {
  let parsed;
  try { parsed = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, ""); } catch { return false; }
  if (parsed === "localhost" || parsed.endsWith(".localhost")) return true;
  if (isIP(parsed)) return true;
  return configured.includes(parsed);
}

test("only loopback names, IP literals and configured hosts pass the Host check", () => {
  fc.assert(fc.property(authority, fc.subarray(["piweb.example"]), (host, configured) => {
    const allowed = isApiRequestHostAllowed(request({ host }), configured, null);
    assert.equal(allowed, expectedHostAllowed(host, configured), host);
  }), { numRuns: 3000 });
});

test("a request relayed from another machine never passes as loopback", () => {
  fc.assert(fc.property(fc.constantFrom("localhost", "127.0.0.1", "[::1]", "a.localhost"), fc.constantFrom("10.0.0.5", "203.0.113.9"), (host, client) => {
    assert.equal(isApiRequestHostAllowed(request({ host, "x-forwarded-for": client }), [], null), false);
  }));
});

test("an Origin naming another host is refused", () => {
  fc.assert(fc.property(
    authority, authority, fc.constantFrom("http", "https"),
    fc.constantFrom(undefined, "same-origin", "same-site", "none", "cross-site"),
    fc.boolean(),
    (host, originHost, scheme, site, proxied) => {
      let a; let b;
      try { a = new URL(`http://${host}`).host; b = new URL(`${scheme}://${originHost}`).host; } catch { return; }
      fc.pre(a.toLowerCase().replace(/\.(?=:|$)/, "") !== b.toLowerCase().replace(/\.(?=:|$)/, ""));
      const headers = { host, origin: `${scheme}://${originHost}` };
      if (site) headers["sec-fetch-site"] = site;
      if (proxied) headers["x-forwarded-proto"] = "https";
      assert.equal(isApiRequestOriginAllowed(request(headers), null), false, JSON.stringify(headers));
    },
  ), { numRuns: 3000 });
});

test("sec-fetch-site: cross-site is always refused", () => {
  fc.assert(fc.property(authority, fc.option(authority, { nil: undefined }), (host, originHost) => {
    const headers = { host, "sec-fetch-site": "cross-site" };
    if (originHost) headers.origin = `http://${originHost}`;
    assert.equal(isApiRequestOriginAllowed(request(headers), null), false);
  }));
});
