// Property tests for splitMarkdownBlocks (perf #1176: streaming markdown block by block).
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { createJiti } from "jiti";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";

const { splitMarkdownBlocks } = await createJiti(import.meta.url).import("./markdown-blocks.ts");

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkRehype, { allowDangerousHtml: true });

function strip(node) {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).filter(([key]) => key !== "position").map(([key, value]) => [key, strip(value)]));
}

function render(markdown) {
  const tree = processor.runSync(processor.parse(markdown));
  return strip(tree.children.filter((node) => !(node.type === "text" && /^\s*$/.test(node.value))));
}

// Lines drawn from the constructs the splitter has to respect.
const markdownLine = fc.oneof(
  fc.constantFrom(
    "", "", "", " ", "# Heading", "## 标题", "Paragraph text.", "继续这一段", "- item", "* item", "+ item",
    "1. first", "2) second", "   indented continuation", "\tTabbed", "```", "```ts", "~~~", "````", "$$", "a + b",
    "> quote", "| a | b |", "| --- | --- |", "| 1 | 2 |", "<details>", "</details>", "`<b>` code", "---", "***",
    "inline $$x$$ math", "text with `code`",
  ),
  fc.string({ maxLength: 12 }).map((s) => s.replace(/\n/g, " ")),
);
const markdownDoc = fc.array(markdownLine, { maxLength: 30 }).map((lines) => lines.join("\n"));

test("the pieces join back to the input", () => {
  fc.assert(fc.property(fc.oneof(markdownDoc, fc.string()), (markdown) => {
    assert.equal(splitMarkdownBlocks(markdown).join(""), markdown);
  }), { numRuns: 2000 });
});

test("every piece but the last ends at a line break after a blank line", () => {
  fc.assert(fc.property(markdownDoc, (markdown) => {
    const pieces = splitMarkdownBlocks(markdown);
    for (const piece of pieces.slice(0, -1)) {
      assert.ok(piece.endsWith("\n"), JSON.stringify(piece));
      const lines = piece.slice(0, -1).split("\n");
      assert.equal(lines.at(-1).trim(), "", `piece does not end with a blank line: ${JSON.stringify(piece)}`);
    }
  }), { numRuns: 2000 });
});

test("splitting is stable: re-splitting a prefix of whole pieces yields the same pieces", () => {
  // While streaming, finished blocks must keep their boundaries as more text arrives.
  fc.assert(fc.property(markdownDoc, markdownDoc, (head, tail) => {
    const whole = `${head}\n\n${tail}`;
    const pieces = splitMarkdownBlocks(whole);
    const prefix = splitMarkdownBlocks(head);
    // Every piece of the prefix but the last (still growing) is unchanged in the whole.
    assert.deepEqual(pieces.slice(0, prefix.length - 1), prefix.slice(0, -1));
  }), { numRuns: 2000 });
});

test("rendering the pieces equals rendering the whole for fence/list/paragraph documents", () => {
  // Restricted to constructs the module promises to handle exactly (no raw HTML, no front matter).
  const safeLine = fc.constantFrom(
    "", "", "", "# Heading", "Paragraph text.", "- item", "1. first", "   indented continuation",
    "```", "```ts", "~~~", "$$", "a + b", "> quote", "text with `code`",
  );
  fc.assert(fc.property(fc.array(safeLine, { maxLength: 20 }).map((l) => l.join("\n")), (markdown) => {
    assert.deepEqual(splitMarkdownBlocks(markdown).flatMap(render), render(markdown));
  }), { numRuns: 500 });
});
