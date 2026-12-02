import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const storage = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
};

const jiti = createJiti(import.meta.url);
const {
  clearLegacySessionUiFlags,
  hasLegacySessionUiFlags,
  legacySessionUiRequests,
  readLegacySessionUiFlags,
} = await jiti.import("./session-ui-legacy.ts");
const { applySessionUiStateRequest, emptySessionUiState, parseSessionUiStateRequest } = await jiti.import("./session-ui-state-shared.ts");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("reads an older build's flags, merging chats with project sessions and dropping what the server refuses (#272)", () => {
  storage.clear();
  assert.equal(hasLegacySessionUiFlags(readLegacySessionUiFlags()), false);
  storage.set("pi-web:pinned-sessions", JSON.stringify([id(1), id(2), 7, "../bad"]));
  storage.set("pi-web:pinned-chats", JSON.stringify([id(3), id(1)]));
  storage.set("pi-web:archived-sessions", JSON.stringify([id(4)]));
  storage.set("pi-web:archived-chats", "not json");
  storage.set("pi-web:pinned-projects", JSON.stringify(["/repo", "", "__proto__"]));
  storage.set("pi-web:archived-projects", JSON.stringify(["/old", "x".repeat(4097)]));
  storage.set("pi-web:unread-session-ids", JSON.stringify([id(9)]));

  const flags = readLegacySessionUiFlags();
  assert.deepEqual(flags, {
    pinnedSessionIds: [id(1), id(2), id(3)],
    archivedSessionIds: [id(4)],
    pinnedProjectRoots: ["/repo"],
    archivedProjectRoots: ["/old"],
  });
  assert.equal(hasLegacySessionUiFlags(flags), true);

  clearLegacySessionUiFlags();
  assert.deepEqual([...storage.keys()], ["pi-web:unread-session-ids"], "only the migrated keys go");
});

test("the requests are valid, chunked, and a row both pinned and archived ends up archived", () => {
  const pinned = Array.from({ length: 501 }, (_, i) => id(i));
  const requests = legacySessionUiRequests({
    pinnedSessionIds: pinned,
    archivedSessionIds: [id(0)],
    pinnedProjectRoots: ["/repo"],
    archivedProjectRoots: ["/old"],
  });
  assert.deepEqual(requests.map((request) => request.action), ["set", "set", "set", "pin-project", "archive-project"]);
  for (const request of requests) assert.equal(parseSessionUiStateRequest(request).ok, true, JSON.stringify(request).slice(0, 80));

  let state = emptySessionUiState();
  state.sessions[id(500)] = { pinnedAt: 1 };
  for (const request of requests) state = applySessionUiStateRequest(state, request, 50).state;
  assert.deepEqual(state.sessions[id(0)], { archivedAt: 50 });
  assert.deepEqual(state.sessions[id(1)], { pinnedAt: 50 });
  assert.deepEqual(state.sessions[id(500)], { pinnedAt: 1 }, "a pin the server held keeps its time");
  assert.deepEqual(state.projects, { "/repo": { pinnedAt: 50, root: "/repo" } });
  assert.deepEqual(state.archivedProjects, { "/old": { archivedAt: 50, root: "/old" } });
});
