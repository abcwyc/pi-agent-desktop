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
// Projects "removed" by builds before the Archive group land in it unchanged.
storage.set("pi-web:archived-projects", JSON.stringify(["/old", 7]));

const posts = [];
globalThis.fetch = async (url, init) => {
  posts.push({ url, body: JSON.parse(init.body) });
  return new Response("{}", { status: 200 });
};

const jiti = createJiti(import.meta.url);
const {
  archiveProjectRoot,
  archivedProjectRootFor,
  bindArchivedProjects,
  readArchivedProjects,
  restoreProjectRoot,
  setArchiveExpanded,
} = await jiti.import("./archived-projects.ts");

test("before the sidebar binds, the store shows an older build's localStorage copy and writes go to the server (#272)", async () => {
  const first = readArchivedProjects();
  assert.deepEqual([...first], ["/old"]);
  assert.equal(readArchivedProjects(), first, "unchanged reads return the same Set");

  archiveProjectRoot("/repo");
  assert.deepEqual([...readArchivedProjects()], ["/old", "/repo"]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(posts.at(-1), {
    url: "/api/sessions/ui-state",
    body: { action: "archive-project", projectKey: "/repo", root: "/repo", archived: true },
  });
  // The store never writes the archive back to localStorage: the sidebar migrates and clears it.
  assert.deepEqual(JSON.parse(storage.get("pi-web:archived-projects")), ["/old", 7]);
});

test("once bound, the store follows the server state and writes through the sidebar's queue", () => {
  const written = [];
  const write = async (request) => { written.push(request); return true; };
  bindArchivedProjects(new Set(["/server"]), write);
  const bound = readArchivedProjects();
  assert.deepEqual([...bound], ["/server"]);
  bindArchivedProjects(new Set(["/server"]), write);
  assert.equal(readArchivedProjects(), bound, "the same roots keep the same snapshot");

  archiveProjectRoot("/server");
  assert.equal(written.length, 0, "archiving twice is a no-op");
  assert.equal(restoreProjectRoot("/missing"), false);
  assert.equal(restoreProjectRoot("/server"), true);
  assert.equal(readArchivedProjects().size, 0);
  assert.deepEqual(written, [{ action: "archive-project", projectKey: "/server", root: "/server", archived: false }]);

  bindArchivedProjects(null, null);
  assert.equal(readArchivedProjects().size, 0, "unbinding keeps the last state");
});

test("a worktree cwd maps to its archived project through the session list", () => {
  const archived = new Set(["/repo"]);
  const sessions = [
    { cwd: "/repo-worktrees/feature", projectRoot: "/repo" },
    { cwd: "/other", projectRoot: null },
  ];
  assert.equal(archivedProjectRootFor("/repo", sessions, archived), "/repo");
  assert.equal(archivedProjectRootFor("/repo-worktrees/feature", sessions, archived), "/repo");
  assert.equal(archivedProjectRootFor("/other", sessions, archived), null);
  assert.equal(archivedProjectRootFor("/unknown", sessions, archived), null);
});

test("the Archive group stores only its unfolded state", () => {
  setArchiveExpanded(true);
  assert.equal(storage.get("pi-web:archive-expanded"), "1");
  setArchiveExpanded(false);
  assert.equal(storage.has("pi-web:archive-expanded"), false);
});
