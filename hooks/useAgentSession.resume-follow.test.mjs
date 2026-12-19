import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import {
  CHAT_SCROLL_REATTACH_TOLERANCE,
  CHAT_SCROLL_TAIL_TOLERANCE,
  getLiveFollowAttached,
  shouldShowScrollToLatest,
} from "../lib/chat-lazy-load.ts";

const source = ts.createSourceFile(
  "useAgentSession.ts",
  await readFile(new URL("./useAgentSession.ts", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
);

function extractCallback(name, context) {
  let expression;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      expression = node.initializer.arguments[0].getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(expression, `expected callback ${name}`);
  const js = ts.transpileModule(`(${expression})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return new Function(...Object.keys(context), `return ${js}`)(...Object.values(context));
}

test("resumeLiveFollow attaches before smooth scroll finishes and keeps following streaming growth", () => {
  let smoothCalls = 0;
  const container = {
    scrollTop: 80,
    clientHeight: 400,
    scrollHeight: 1600,
    scrollTo({ top, behavior }) {
      if (behavior === "smooth") {
        smoothCalls += 1;
        // Simulate an intermediate smooth-scroll frame still short of the tail.
        this.scrollTop = Math.min(top - this.clientHeight, this.scrollTop + 400);
        return;
      }
      this.scrollTop = top - this.clientHeight;
    },
  };
  const context = {
    scrollContainerRef: { current: container },
    isNearBottomRef: { current: false },
    previousScrollTopRef: { current: 80 },
    agentRunningRef: { current: true },
    liveFollowFrameRef: { current: null },
    cancelAnimationFrame() {},
    CHAT_SCROLL_REATTACH_TOLERANCE,
    CHAT_SCROLL_TAIL_TOLERANCE,
    getLiveFollowAttached,
    shouldShowScrollToLatest,
    setShowScrollToBottom(value) {
      context.visible = typeof value === "function" ? value(context.visible) : value;
    },
    visible: true,
  };
  context.scrollToBottom = extractCallback("scrollToBottom", context);
  const resume = extractCallback("resumeLiveFollow", context);
  const onScroll = extractCallback("handleScrollPositionChange", context);

  // Ordinary scrollToBottom must not attach a detached reader.
  context.scrollToBottom("instant");
  assert.equal(context.isNearBottomRef.current, false);

  container.scrollTop = 80;
  context.previousScrollTopRef.current = 80;
  resume();
  assert.equal(smoothCalls, 1);
  assert.equal(context.isNearBottomRef.current, true);
  assert.equal(context.visible, false);

  // Streaming grows the transcript while the smooth scroll is mid-flight.
  container.scrollHeight += 500;
  onScroll();
  assert.equal(context.isNearBottomRef.current, true);

  // A subsequent upward scroll by the user must still detach live follow.
  container.scrollTop -= 120;
  onScroll();
  assert.equal(context.isNearBottomRef.current, false);
  assert.equal(context.visible, true);
});
