// Property tests for the /api/files containment boundary (#1, #388, #748).
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { isPathWithinRoots, hasParentDirectorySegment } = await createJiti(import.meta.url).import("./path-security.ts");

const segment = fc.string({ unit: fc.constantFrom(..."abcXYZ_-. 中"), minLength: 1, maxLength: 6 })
  .filter((s) => s !== "." && s !== "..");
const segments = fc.array(segment, { maxLength: 4 });
const posixRoot = segments.filter((s) => s.length > 0).map((s) => `/${s.join("/")}`);
const winRoot = fc.tuple(fc.constantFrom("C", "d"), segments).map(([drive, s]) => `${drive}:\\${s.join("\\")}`);

test("a root contains itself and everything below it", () => {
  fc.assert(fc.property(posixRoot, segments, (root, rel) => {
    assert.ok(isPathWithinRoots([root, ...rel].join("/"), new Set([root])));
    assert.ok(isPathWithinRoots(`${root}/`, new Set([root])));
  }));
});

test("a sibling sharing the root's name as a prefix is outside it", () => {
  fc.assert(fc.property(posixRoot, segment, segments, (root, suffix, rel) => {
    const sibling = [`${root}${suffix}`, ...rel].join("/");
    assert.equal(isPathWithinRoots(sibling, new Set([root])), false, sibling);
  }));
});

test("climbing out with .. is outside the root", () => {
  fc.assert(fc.property(posixRoot, segments, segment, (root, rel, escape) => {
    const ups = Array(rel.length + 1).fill("..");
    const target = [root, ...rel, ...ups, `${escape}-x`].join("/");
    assert.equal(isPathWithinRoots(target, new Set([root])), false, target);
  }));
});

test("Windows paths ignore separator style and case", () => {
  fc.assert(fc.property(winRoot, segments, (root, rel) => {
    const target = [root, ...rel].join("/").toUpperCase();
    assert.ok(isPathWithinRoots(target, new Set([root])), `${target} in ${root}`);
  }));
});

test("hasParentDirectorySegment matches a literal .. segment", () => {
  fc.assert(fc.property(segments, segments, fc.boolean(), (a, b, withUp) => {
    const parts = withUp ? [...a, "..", ...b] : [...a, ...b];
    assert.equal(hasParentDirectorySegment(`/${parts.join("/")}`), withUp);
  }));
});
