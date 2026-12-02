// Invariants of the MCP settings masking: a literal credential never reaches the browser.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { maskUrl, urlSecretParts, maskArgs, argSecretParts, maskCommand, SECRET_MASK } =
  await createJiti(import.meta.url).import("./mcp-secrets.ts");

const alnum = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
// Credentials shaped like the ones people paste.
const secret = fc.oneof(
  fc.string({ unit: fc.constantFrom(...alnum), minLength: 36, maxLength: 36 }).map((s) => `ghp_${s}`),
  fc.string({ unit: fc.constantFrom(...alnum), minLength: 32, maxLength: 40 }).map((s) => `sk-${s}`),
  fc.string({ unit: fc.constantFrom(...alnum), minLength: 12, maxLength: 20 }).map((s) => `pw${s}Q9`),
);
const host = fc.constantFrom("mcp.example.com", "localhost:8080", "10.0.0.2");
const word = fc.constantFrom("api", "v1", "mcp", "sse", "x");
const pathPart = fc.array(word, { maxLength: 3 }).map((p) => (p.length ? `/${p.join("/")}` : ""));

// A URL holding the secret in one of the places servers take it.
const urlWithSecret = fc.tuple(secret, host, pathPart, fc.constantFrom("https", "http", "wss", "redis", "postgres"), fc.integer({ min: 0, max: 7 }))
  .map(([s, h, p, scheme, at]) => {
    // A bare path segment or query part is recognised by its shape alone, so only token-shaped values go there.
    const where = (at === 4 || at === 5) && s.startsWith("pw") ? 2 : at;
    const enc = encodeURIComponent(s);
    switch (where) {
      case 0: return { url: `${scheme}://user:${enc}@${h}${p}`, secret: s };
      case 1: return { url: `${scheme}://${enc}@${h}${p}`, secret: s };
      case 2: return { url: `${scheme}://${h}${p}?api_key=${enc}`, secret: s };
      case 3: return { url: `${scheme}://${h}${p}?foo=1&token=${enc}#x`, secret: s };
      case 4: return { url: `${scheme}://${h}${p}/${enc}/sse`, secret: s };
      case 5: return { url: `${scheme}://${h}${p}?${enc}`, secret: s };
      case 6: return { url: `${scheme}://${h}${p}#access_token=${enc}`, secret: s };
      default: return { url: `${scheme}://${h}${p};password=${enc}`, secret: s };
    }
  });

test("maskUrl removes the credential wherever it sits", () => {
  fc.assert(fc.property(urlWithSecret, ({ url, secret: s }) => {
    const { value, masked } = maskUrl(url);
    assert.ok(masked, url);
    assert.ok(!value.includes(s) && !value.includes(encodeURIComponent(s)), `${url} → ${value}`);
    assert.ok(urlSecretParts(url).some((part) => part.includes(s)), "the secret is reported as hidden");
  }), { numRuns: 3000 });
});

test("maskUrl is idempotent and leaves a masked URL alone", () => {
  fc.assert(fc.property(urlWithSecret, ({ url }) => {
    const once = maskUrl(url).value;
    assert.equal(maskUrl(once).value, once);
  }), { numRuns: 2000 });
});

test("${VAR} placeholders are kept: they say where the secret comes from", () => {
  fc.assert(fc.property(host, fc.constantFrom("${TOKEN}", "${API_KEY}", "$GITHUB_TOKEN"), (h, ref) => {
    for (const url of [`https://${h}/mcp?api_key=${ref}`, `https://${ref}:${ref}@${h}/mcp`]) {
      assert.deepEqual(maskUrl(url), { value: url, masked: false });
    }
  }));
});

const argsWithSecret = fc.tuple(secret, fc.array(fc.constantFrom("-y", "@scope/server", "--port", "3000", "stdio"), { maxLength: 4 }), fc.integer({ min: 0, max: 7 }))
  .map(([s, noise, where]) => {
    const forms = [
      ["--token", s], [`--api-key=${s}`], ["-k", s], ["--auth", `user:${s}`],
      ["--header", `Authorization: Bearer ${s}`], [`API_KEY=${s}`], [s.startsWith("pw") ? `--password=${s}` : s], ["--url", `https://h.example/mcp?key=${s}`],
    ];
    return { args: [...noise, ...forms[where], ...noise], secret: s };
  });

test("maskArgs removes the credential from every argument form", () => {
  fc.assert(fc.property(argsWithSecret, ({ args, secret: s }) => {
    const { args: maskedArgs, masked } = maskArgs(args);
    assert.ok(masked, JSON.stringify(args));
    assert.ok(maskedArgs.every((a) => !a.includes(s)), `${JSON.stringify(args)} → ${JSON.stringify(maskedArgs)}`);
    assert.ok(argSecretParts(args).some((part) => part.includes(s)));
    assert.equal(maskedArgs.length, args.length);
  }), { numRuns: 3000 });
});

test("maskCommand removes the credential from a whole command line", () => {
  fc.assert(fc.property(argsWithSecret, ({ args, secret: s }) => {
    const line = ["npx", ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(" ");
    const { value } = maskCommand(line);
    assert.ok(!value.includes(s), `${line} → ${value}`);
    assert.ok(value.includes(SECRET_MASK));
  }), { numRuns: 3000 });
});
