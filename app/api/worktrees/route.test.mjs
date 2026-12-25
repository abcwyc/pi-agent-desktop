import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { existsSync, realpathSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const route = await jiti.import("./route.ts");
const fetchRoute = await jiti.import("./fetch/route.ts");
const { allowFileRoot, getAllowedFileRoots, isExistingFilePathAllowed } = await jiti.import("../../../lib/file-access.ts");

// Seed the allowed-roots cache so the route never scans the real session store.
function allowOnly(...roots) {
  globalThis.__piAllowedRootsCache = { roots: new Set(roots), expiresAt: Date.now() + 60_000 };
}

function call(handler, method, body) {
  return handler(new Request("http://localhost/api/worktrees", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

// Its own identity and no signing: a CI runner has no git config to commit with.
const GIT_CONFIG = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
const git = (cwd, ...args) => execFileSync("git", [...GIT_CONFIG, ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

async function listing(cwd) {
  const response = await route.GET(new Request(`http://localhost/api/worktrees?cwd=${encodeURIComponent(cwd)}`));
  return { status: response.status, body: await response.json() };
}

async function mutate(handler, method, body) {
  const response = await call(handler, method, body);
  return { status: response.status, body: await response.json() };
}

/** Only what the test allows with allowFileRoot(), never the real session store. */
function resetAllowedRoots() {
  allowOnly();
  delete globalThis.__piAdditionalAllowedRoots;
}

async function tempRepo(t) {
  // realpath: macOS tmpdir is a symlink and git reports real paths.
  const parent = realpathSync(await mkdtemp(path.join(os.tmpdir(), "pi-web-worktrees-route-")));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const repo = path.join(parent, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  await writeFile(path.join(repo, "README.md"), "hi\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  return { parent, repo };
}

test("every method refuses a cwd outside the allowed roots before running git", async (t) => {
  const { repo } = await tempRepo(t);
  allowOnly(path.join(os.tmpdir(), "somewhere-else"));

  const list = await route.GET(new Request(`http://localhost/api/worktrees?cwd=${encodeURIComponent(repo)}`));
  assert.equal(list.status, 403);
  assert.equal((await call(route.POST, "POST", { cwd: repo, branch: "feature" })).status, 403);
  assert.equal((await call(route.PUT, "PUT", { cwd: repo, branch: "main" })).status, 403);
  assert.equal((await call(route.DELETE, "DELETE", { cwd: repo, path: repo })).status, 403);
  assert.equal((await call(fetchRoute.POST, "POST", { cwd: repo })).status, 403);
  assert.equal(existsSync(`${repo}-worktrees`), false);
});

test("missing fields answer 400", async () => {
  allowOnly();
  assert.equal((await route.GET(new Request("http://localhost/api/worktrees"))).status, 400);
  assert.equal((await call(route.POST, "POST", { branch: "x" })).status, 400);
  assert.equal((await call(route.POST, "POST", { cwd: "/tmp" })).status, 400);
  assert.equal((await call(route.PUT, "PUT", { cwd: "/tmp", branch: 3 })).status, 400);
  assert.equal((await call(route.DELETE, "DELETE", { cwd: "/tmp" })).status, 400);
});

test("create, list, switch and remove a worktree inside an allowed repo", async (t) => {
  const { repo } = await tempRepo(t);
  allowOnly(repo);

  const created = await call(route.POST, "POST", { cwd: repo, branch: "feature/x" });
  assert.equal(created.status, 200);
  const { path: worktreePath, branch } = await created.json();
  assert.equal(branch, "feature/x");
  assert.equal(path.dirname(worktreePath), `${repo}-worktrees`);
  assert.equal(git(worktreePath, "branch", "--show-current"), "feature/x");

  const listed = await route.GET(new Request(`http://localhost/api/worktrees?cwd=${encodeURIComponent(repo)}&branches=1`));
  assert.equal(listed.status, 200);
  const listing = await listed.json();
  assert.equal(listing.isGit, true);
  assert.deepEqual(listing.worktrees.map((w) => w.path).sort(), [repo, worktreePath].sort());
  assert.ok(listing.branches.includes("main"));

  // Switching the main checkout in place, and refusing an option-like name.
  git(repo, "branch", "other");
  const switched = await call(route.PUT, "PUT", { cwd: repo, branch: "other" });
  assert.equal(switched.status, 200);
  assert.equal(git(repo, "branch", "--show-current"), "other");
  const optionLike = await call(route.PUT, "PUT", { cwd: repo, branch: "--orphan=evil" });
  assert.equal(optionLike.status, 400);
  assert.equal(git(repo, "branch", "--show-current"), "other");

  // A dirty worktree needs force; the main worktree is never removable.
  await writeFile(path.join(worktreePath, "dirty.txt"), "x");
  const dirty = await call(route.DELETE, "DELETE", { cwd: repo, path: worktreePath });
  assert.equal(dirty.status, 409);
  assert.equal((await dirty.json()).dirty, true);
  const forced = await call(route.DELETE, "DELETE", { cwd: repo, path: worktreePath, force: true });
  assert.equal(forced.status, 200);
  assert.equal(existsSync(worktreePath), false);

  const main = await call(route.DELETE, "DELETE", { cwd: repo, path: repo, force: true });
  assert.equal(main.status, 400);
  assert.equal(existsSync(path.join(repo, "README.md")), true);
});

test("remove refuses a path that is not a worktree of the repository", async (t) => {
  const { repo, parent } = await tempRepo(t);
  allowOnly(repo);
  const stranger = path.join(parent, "stranger");
  execFileSync("git", ["init", "-q", stranger]);

  const response = await call(route.DELETE, "DELETE", { cwd: repo, path: stranger, force: true });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Not a worktree of this repository/);
  assert.equal(existsSync(stranger), true);
});

test("a repository subdirectory does not expose or allow the enclosing repo and its worktrees", async (t) => {
  const { POST, DELETE } = route;
  const base = realpathSync(await mkdtemp(path.join(os.tmpdir(), "pi-web-worktrees-roots-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  t.after(resetAllowedRoots);
  resetAllowedRoots();
  const repo = path.join(base, "monorepo");
  const subdir = path.join(repo, "packages", "public");
  const siblingSecret = path.join(repo, "packages", "secret");
  fs.mkdirSync(subdir, { recursive: true });
  fs.mkdirSync(siblingSecret, { recursive: true });
  git(repo, "init", "--quiet", "-b", "main");
  git(repo, "commit", "--quiet", "--allow-empty", "-m", "base");
  const linked = path.join(base, "monorepo-worktrees", "other");
  git(repo, "worktree", "add", "--quiet", "-b", "other", linked);
  const linkedSubdir = path.join(linked, "packages", "public");
  fs.mkdirSync(linkedSubdir, { recursive: true });

  // Only the subdirectory was opened as a workspace; the enclosing repo and its worktrees were not.
  allowFileRoot(subdir);

  const subListing = await listing(subdir);
  assert.equal(subListing.status, 200);
  assert.equal(subListing.body.isGit, true);
  assert.equal(subListing.body.isTopLevel, false);
  assert.equal(subListing.body.projectRoot, subdir);
  assert.equal(subListing.body.currentWorktreePath, null);
  assert.deepEqual(subListing.body.worktrees, []);

  // Neither the enclosing repository, sibling folders, nor linked worktrees became allowed.
  let roots = await getAllowedFileRoots();
  assert.equal(isExistingFilePathAllowed(subdir, roots), true);
  assert.equal(isExistingFilePathAllowed(repo, roots), false);
  assert.equal(isExistingFilePathAllowed(siblingSecret, roots), false);
  assert.equal(isExistingFilePathAllowed(linked, roots), false);

  // POST / DELETE must also refuse a subdirectory rather than creating/allowing or removing repo worktrees.
  const created = await mutate(POST, "POST", { cwd: subdir, branch: "escape" });
  assert.equal(created.status, 403);
  const escapedPath = path.join(base, "monorepo-worktrees", "escape");
  assert.equal(fs.existsSync(escapedPath), false);
  roots = await getAllowedFileRoots();
  assert.equal(isExistingFilePathAllowed(repo, roots), false);

  const deleted = await mutate(DELETE, "DELETE", { cwd: subdir, path: linked, force: true });
  assert.equal(deleted.status, 403);
  assert.equal(fs.existsSync(linked), true);

  // Same boundary for a subdirectory inside a linked worktree.
  resetAllowedRoots();
  allowFileRoot(linkedSubdir);
  const linkedSubListing = await listing(linkedSubdir);
  assert.equal(linkedSubListing.status, 200);
  assert.equal(linkedSubListing.body.isGit, true);
  assert.equal(linkedSubListing.body.isTopLevel, false);
  assert.equal(linkedSubListing.body.currentWorktreePath, null);
  assert.deepEqual(linkedSubListing.body.worktrees, []);
  roots = await getAllowedFileRoots();
  assert.equal(isExistingFilePathAllowed(repo, roots), false);
  assert.equal(isExistingFilePathAllowed(linked, roots), false);
  assert.equal((await mutate(POST, "POST", { cwd: linkedSubdir, branch: "escape2" })).status, 403);

  // Opening the repository root itself still lists and allows its worktrees.
  resetAllowedRoots();
  allowFileRoot(repo);
  const rootListing = await listing(repo);
  assert.equal(rootListing.status, 200);
  assert.equal(rootListing.body.isGit, true);
  assert.equal(rootListing.body.isTopLevel, true);
  assert.equal(rootListing.body.currentWorktreePath, repo);
  assert.equal(rootListing.body.worktrees.length, 2);
  roots = await getAllowedFileRoots();
  assert.equal(isExistingFilePathAllowed(linked, roots), true);
});

test("POST and DELETE still manage worktrees from bare and .bare roots and keep 400 on non-git folders", async (t) => {
  const { POST, DELETE } = route;
  const base = realpathSync(await mkdtemp(path.join(os.tmpdir(), "pi-web-worktrees-roots-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  t.after(resetAllowedRoots);
  resetAllowedRoots();
  const source = path.join(base, "bare-source");
  fs.mkdirSync(source);
  git(source, "init", "--quiet", "-b", "main");
  git(source, "commit", "--quiet", "--allow-empty", "-m", "base");

  // Bare clone root (SessionSidebar sends project.root = bare clone path for worktree mutations).
  const bare = path.join(base, "bare.git");
  git(base, "clone", "--quiet", "--bare", source, bare);
  allowFileRoot(bare);
  const bareCreated = await mutate(POST, "POST", { cwd: bare, branch: "bare-feat" });
  assert.equal(bareCreated.status, 200);
  assert.equal(fs.existsSync(bareCreated.body.path), true);
  const bareRemoved = await mutate(DELETE, "DELETE", { cwd: bare, path: bareCreated.body.path });
  assert.equal(bareRemoved.status, 200);
  assert.equal(fs.existsSync(bareCreated.body.path), false);

  // `.bare` layout project root (`project/.git` points at `project/.bare`).
  const dotBareProject = path.join(base, "dotbare-project");
  fs.mkdirSync(dotBareProject);
  git(base, "clone", "--quiet", "--bare", source, path.join(dotBareProject, ".bare"));
  fs.writeFileSync(path.join(dotBareProject, ".git"), "gitdir: ./.bare\n");
  allowFileRoot(dotBareProject);
  const dotBareCreated = await mutate(POST, "POST", { cwd: dotBareProject, branch: "dotbare-feat" });
  assert.equal(dotBareCreated.status, 200);
  assert.equal(fs.existsSync(dotBareCreated.body.path), true);
  const dotBareRemoved = await mutate(DELETE, "DELETE", { cwd: dotBareProject, path: dotBareCreated.body.path });
  assert.equal(dotBareRemoved.status, 200);
  assert.equal(fs.existsSync(dotBareCreated.body.path), false);

  // A non-git folder still answers 400 (git error), not 403.
  const plainDir = path.join(base, "plain-post");
  fs.mkdirSync(plainDir);
  allowFileRoot(plainDir);
  const nonGit = await mutate(POST, "POST", { cwd: plainDir, branch: "feat" });
  assert.equal(nonGit.status, 400);
});
