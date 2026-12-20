import assert from "node:assert/strict";
import test from "node:test";
import { orderProjects, projectMoveRequest } from "./project-order.ts";
import { applySessionUiStateRequest, emptySessionUiState, parseSessionUiStateRequest } from "./session-ui-state-shared.ts";

const projects = (...paths) => paths.map((projectRoot) => ({ projectRoot }));
const roots = (list) => list.map((project) => project.projectRoot);

/** Moves through the server's own rules and returns the new state. */
function move(state, band, source, target, position) {
  const request = projectMoveRequest(band, state.projectOrder ?? [], source, target, position);
  const parsed = parseSessionUiStateRequest(request);
  assert.equal(parsed.ok, true);
  return applySessionUiStateRequest(state, parsed.request, 1).state;
}

test("saved order survives activity changes and new projects come first", () => {
  assert.deepEqual(roots(orderProjects(projects("new-b", "c", "a", "new-a", "b"), ["a", "b", "c"])), ["new-b", "new-a", "a", "b", "c"]);
  const unsaved = projects("b", "a");
  assert.equal(orderProjects(unsaved, []), unsaved);
});

test("a move lands where it was dropped, the first one included", () => {
  const band = ["a", "b", "c"];
  for (const [source, target, position, expected] of [
    ["c", "a", "before", ["c", "a", "b"]],
    ["a", "c", "after", ["b", "c", "a"]],
    ["a", "c", "before", ["b", "a", "c"]],
    ["c", "a", "after", ["a", "c", "b"]],
  ]) {
    const state = move(emptySessionUiState(), band, source, target, position);
    assert.deepEqual(roots(orderProjects(projects("b", "c", "a"), state.projectOrder)), expected);
  }
});

test("a move keeps the place of projects not shown", () => {
  const state = { ...emptySessionUiState(), projectOrder: ["a", "hidden", "b"] };
  assert.deepEqual(move(state, ["a", "b"], "b", "a", "before").projectOrder, ["b", "a", "hidden"]);
});

test("a move across bands, onto itself or onto a project gone is refused", () => {
  assert.equal(projectMoveRequest(["a", "b"], [], "a", "pinned", "before"), null);
  assert.equal(projectMoveRequest(["a", "b"], [], "a", "a", "after"), null);
  assert.equal(projectMoveRequest(["a", "b"], [], "gone", "a", "after"), null);
});
