// Property tests for the MCP paste parser's quoting round trip.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";

const { splitShellWords, formatShellCommand, quoteShellWord, literalWord } =
  await createJiti(import.meta.url).import("./shell-words.ts");

const word = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 16 }),
  fc.string({ unit: fc.constantFrom(..."ab $'\"\\`|&;<>()#*?[]{}!~=\n\t:/.-^"), maxLength: 12 }),
  fc.constantFrom("C:\\Users\\me", "\\\\host\\share", "${HOME}", "$PATH", "--flag=value", "''", "'"),
);

test("formatShellCommand output splits back into the same literal words", () => {
  fc.assert(fc.property(fc.array(word, { minLength: 1, maxLength: 6 }), (words) => {
    const result = splitShellWords(formatShellCommand(words));
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.words.map(literalWord), words);
  }), { numRuns: 3000 });
});

test("quoteShellWord leaves safe words alone and is never empty", () => {
  fc.assert(fc.property(word, (w) => {
    const quoted = quoteShellWord(w);
    assert.ok(quoted.length > 0);
    if (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(w)) assert.equal(quoted, w);
  }));
});

test("splitShellWords never throws on arbitrary input", () => {
  fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 40 }), (input) => {
    const result = splitShellWords(input);
    assert.equal(typeof result.ok, "boolean");
  }), { numRuns: 3000 });
});
