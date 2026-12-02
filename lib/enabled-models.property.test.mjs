// Invariants of the enabledModels minimal-edit engine (#930, #1427, #1529).
//
// A small model of pi's resolver stands in for the SDK: exact refs, `p/*`
// (no slash in the id), `p/**`, `**`, and `:level` pins; anything else is stale.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { computeEnabledModelsState, setModelsEnabled, pruneStaleEnabledModels, modelRefProvider } =
  await createJiti(import.meta.url).import("./enabled-models.ts");

const UNIVERSE = ["a/m1", "a/m2", "a/m3", "b/x/y", "b/z", "c/only"];
const LEVELS = ["low", "high", "xhigh"];

function resolvePattern(pattern, available) {
  let body = pattern;
  let pin;
  const colon = pattern.lastIndexOf(":");
  if (colon > 0 && LEVELS.includes(pattern.slice(colon + 1))) {
    body = pattern.slice(0, colon);
    pin = pattern.slice(colon + 1);
  }
  let matched;
  if (body === "**") matched = [...available];
  else if (body.endsWith("/**")) matched = available.filter((ref) => modelRefProvider(ref) === body.slice(0, -3));
  else if (body.endsWith("/*")) {
    const p = body.slice(0, -2);
    matched = available.filter((ref) => modelRefProvider(ref) === p && !ref.slice(p.length + 1).includes("/"));
  } else matched = available.filter((ref) => ref === body);
  return { pattern, matched, ...(pin ? { pin } : {}) };
}

function input(patterns, available) {
  const providerGlobs = {};
  for (const p of new Set(available.map(modelRefProvider))) {
    const refs = available.filter((r) => modelRefProvider(r) === p);
    providerGlobs[p] = refs.some((r) => r.slice(p.length + 1).includes("/")) ? `${p}/**` : `${p}/*`;
  }
  return {
    patterns,
    availableRefs: available,
    resolutions: (patterns ?? []).map((pattern) => resolvePattern(pattern, available)),
    providerGlobs,
  };
}

const pattern = fc.oneof(
  fc.constantFrom(...UNIVERSE),
  fc.tuple(fc.constantFrom(...UNIVERSE), fc.constantFrom(...LEVELS)).map(([r, l]) => `${r}:${l}`),
  fc.constantFrom("a/*", "b/**", "c/*", "**", "z/gone", "a/old-model", "d/*"),
);
const scenario = fc.record({
  available: fc.subarray(UNIVERSE, { minLength: 1 }),
  patterns: fc.option(fc.array(pattern, { maxLength: 6 }), { nil: undefined }),
  refs: fc.subarray(UNIVERSE, { minLength: 1 }),
  enable: fc.boolean(),
});

function enabledSet(patterns, available) {
  return new Set(computeEnabledModelsState(input(patterns, available)).enabled);
}

test("a toggle changes exactly the requested models", () => {
  fc.assert(fc.property(scenario, ({ available, patterns, refs, enable }) => {
    const before = enabledSet(patterns, available);
    const edit = setModelsEnabled(input(patterns, available), refs, enable);
    const targets = refs.filter((r) => available.includes(r));
    const expected = new Set(before);
    for (const r of targets) {
      if (enable) expected.add(r);
      else expected.delete(r);
    }
    if (!edit.ok) {
      assert.equal(edit.reason, "last-model");
      assert.equal(expected.size, 0, "refused only when nothing would stay on");
      return;
    }
    assert.ok(expected.size > 0 || targets.length === 0);
    assert.deepEqual([...enabledSet(edit.patterns, available)].sort(), [...expected].sort(),
      JSON.stringify({ patterns, out: edit.patterns }));
  }), { numRuns: 5000 });
});

test("stale patterns survive every toggle, in order", () => {
  fc.assert(fc.property(scenario, ({ available, patterns, refs, enable }) => {
    const stale = computeEnabledModelsState(input(patterns, available)).stalePatterns;
    const edit = setModelsEnabled(input(patterns, available), refs, enable);
    if (!edit.ok) return;
    const out = edit.patterns ?? [];
    assert.deepEqual(out.filter((p) => stale.includes(p)), stale.filter((p) => out.includes(p)));
    for (const p of stale) assert.ok(out.includes(p), `lost stale ${p}: ${JSON.stringify({ patterns, out })}`);
  }), { numRuns: 5000 });
});

test("thinking pins of models that stay on are kept", () => {
  fc.assert(fc.property(scenario, ({ available, patterns, refs, enable }) => {
    const before = computeEnabledModelsState(input(patterns, available));
    const edit = setModelsEnabled(input(patterns, available), refs, enable);
    if (!edit.ok) return;
    const after = computeEnabledModelsState(input(edit.patterns, available));
    for (const [ref, level] of Object.entries(before.pins)) {
      if (after.enabled.includes(ref)) assert.equal(after.pins[ref], level, JSON.stringify({ patterns, out: edit.patterns }));
    }
  }), { numRuns: 5000 });
});

test("a repeated toggle is a no-op", () => {
  fc.assert(fc.property(scenario, ({ available, patterns, refs, enable }) => {
    const first = setModelsEnabled(input(patterns, available), refs, enable);
    if (!first.ok) return;
    const second = setModelsEnabled(input(first.patterns, available), refs, enable);
    assert.ok(second.ok);
    assert.deepEqual(second.patterns, first.patterns, JSON.stringify({ patterns, first: first.patterns }));
  }), { numRuns: 5000 });
});

test("the order of providers in the cycling order is kept", () => {
  // Within a provider the order may change: a fully enabled provider is
  // rewritten as its glob, in catalog order, at its first entry's place (the
  // glob then picks up renamed and new models). Providers keep their order.
  const providersOf = (refs) => [...new Set(refs.map(modelRefProvider))];
  fc.assert(fc.property(scenario, ({ available, patterns, refs, enable }) => {
    const before = computeEnabledModelsState(input(patterns, available));
    if (before.allEnabled) return;
    const edit = setModelsEnabled(input(patterns, available), refs, enable);
    if (!edit.ok) return;
    // Once nothing narrows the list the setting is dropped (as pi's TUI does) and catalog order applies.
    if (edit.patterns === undefined) return;
    const after = computeEnabledModelsState(input(edit.patterns, available)).enabled;
    const kept = providersOf(before.enabled.filter((r) => after.includes(r)));
    assert.deepEqual(providersOf(after).filter((p) => kept.includes(p)), kept, JSON.stringify({ patterns, out: edit.patterns }));
  }), { numRuns: 5000 });
});

test("prune keeps the enabled selection and drops only stale patterns", () => {
  fc.assert(fc.property(scenario, ({ available, patterns }) => {
    const before = computeEnabledModelsState(input(patterns, available));
    const edit = pruneStaleEnabledModels(input(patterns, available));
    assert.ok(edit.ok);
    const after = computeEnabledModelsState(input(edit.patterns, available));
    // Same selection; once nothing narrows it, the setting goes and catalog order applies.
    assert.deepEqual([...after.enabled].sort(), [...before.enabled].sort());
    if (!after.allEnabled) assert.deepEqual(after.enabled, before.enabled);
    assert.deepEqual(after.stalePatterns, []);
  }), { numRuns: 3000 });
});
