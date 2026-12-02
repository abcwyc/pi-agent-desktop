// Invariants of the chat's local file links (#708, #841, sandbox: links).
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { isPathInside, normalizeSandboxFileHref, resolveLocalFileHref, resolveLocalFilePath } =
  await createJiti(import.meta.url).import("./file-links.ts");

const name = fc.string({ unit: fc.constantFrom(..."abXY_-. 中%"), minLength: 1, maxLength: 5 });
const segment = fc.oneof({ weight: 4, arbitrary: name }, fc.constantFrom("..", ".", ""));
const posixBase = fc.array(name.filter((s) => s !== "." && s !== ".."), { minLength: 1, maxLength: 3 }).map((s) => `/${s.join("/")}`);
const winBase = fc.tuple(fc.constantFrom("C", "d"), fc.array(name.filter((s) => s !== "." && s !== ".."), { maxLength: 3 }))
  .map(([drive, s]) => `${drive}:\\${s.join("\\")}`);
const relPath = fc.array(segment, { minLength: 1, maxLength: 6 }).map((s) => s.join("/")).filter((p) => !p.trim().startsWith("/"));
const isAbsolute = (p) => p.startsWith("/") || /^[a-zA-Z]:\//.test(p);

test("a resolved href is absolute and has no . or .. segment", () => {
  fc.assert(fc.property(fc.oneof(posixBase, winBase), fc.oneof(relPath, relPath.map((p) => `/${p}`), relPath.map((p) => `C:/${p}`)), (base, href) => {
    const resolved = resolveLocalFileHref(href, base);
    if (resolved === null) return;
    assert.ok(isAbsolute(resolved), `${href} from ${base} → ${resolved}`);
    assert.ok(!resolved.split("/").slice(1).some((s) => s === "." || s === ".."), resolved);
  }), { numRuns: 3000 });
});

test("a relative href never resolves outside the relative root", () => {
  fc.assert(fc.property(fc.oneof(posixBase, winBase), relPath, (base, href) => {
    const resolved = resolveLocalFileHref(href, base);
    if (resolved === null) return;
    assert.ok(isPathInside(resolved, base), `${href} from ${base} → ${resolved}`);
  }), { numRuns: 3000 });
});

test("resolveLocalFilePath keeps a drive or root it started from", () => {
  fc.assert(fc.property(fc.oneof(posixBase, winBase), relPath, (base, rel) => {
    const resolved = resolveLocalFilePath(rel, base);
    if (resolved === null) return;
    assert.ok(isAbsolute(resolved), `${rel} from ${base} → ${resolved}`);
  }), { numRuns: 3000 });
});

test("a normalized sandbox: href never points at another host", () => {
  const raw = fc.string({ unit: fc.constantFrom(..."/\\abc.%09%0a\t\n:@?#"), maxLength: 16 });
  fc.assert(fc.property(raw, (rest) => {
    const href = normalizeSandboxFileHref(`sandbox:${rest}`);
    if (href === "") return;
    assert.equal(new URL(href, "http://127.0.0.1:30141/").host, "127.0.0.1:30141", `sandbox:${rest} → ${href}`);
  }), { numRuns: 5000 });
});

test("isPathInside: a root contains itself and its children, never a prefix-named sibling", () => {
  fc.assert(fc.property(fc.oneof(posixBase, winBase), name.filter((s) => s !== "." && s !== ".."), (root, child) => {
    const slash = root.replace(/\\/g, "/").replace(/\/+$/, "");
    assert.ok(isPathInside(root, root));
    assert.ok(isPathInside(`${slash}/${child}`, root));
    assert.equal(isPathInside(`${slash}${child}x`, root), false);
  }));
});
