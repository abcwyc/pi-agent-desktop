import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });

async function loadSubject() {
  return jiti.import("./file-upload.ts");
}

test("validates upload names without accepting paths or duplicates", async () => {
  const { validateUploadFileNames } = await loadSubject();

  assert.equal(validateUploadFileNames(["one.txt", "two file.md"]), null);
  assert.match(validateUploadFileNames(["../secret.txt"]), /must not contain a path/);
  assert.match(validateUploadFileNames(["folder\\secret.txt"]), /must not contain a path/);
  assert.match(validateUploadFileNames(["same.txt", "same.txt"]), /Duplicate/);
  assert.match(validateUploadFileNames([]), /No files/);
});

test("finds conflicts and prevents replacing directories", async (t) => {
  const { inspectUploadTargets } = await loadSubject();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-upload-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(path.join(root, "file.txt"), "old");
  fs.mkdirSync(path.join(root, "directory"));

  assert.deepEqual(
    inspectUploadTargets(root, ["new.txt", "file.txt", "directory"]),
    {
      conflicts: ["file.txt", "directory"],
      nonReplaceable: ["directory"],
    },
  );
});

test("prevents replacing symbolic links", async (t) => {
  const { inspectUploadTargets } = await loadSubject();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-upload-link-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(path.join(root, "file.txt"), "old");
  try {
    fs.symlinkSync("file.txt", path.join(root, "link.txt"));
  } catch (error) {
    if (error?.code === "EPERM") {
      t.skip("Creating symbolic links requires additional privileges on this platform");
      return;
    }
    throw error;
  }

  assert.deepEqual(
    inspectUploadTargets(root, ["link.txt"]),
    {
      conflicts: ["link.txt"],
      nonReplaceable: ["link.txt"],
    },
  );
});

test("parses only supported conflict strategies", async () => {
  const { parseUploadConflictStrategy } = await loadSubject();

  assert.equal(parseUploadConflictStrategy(null), "error");
  assert.equal(parseUploadConflictStrategy("overwrite"), "overwrite");
  assert.equal(parseUploadConflictStrategy("skip"), "skip");
  assert.equal(parseUploadConflictStrategy("rename"), null);
});

test("refuses .git as Git reads it on NTFS and case-insensitive disks (#1867)", async () => {
  const { isGitName, isInsideGitDirectory, validateUploadFileNames } = await loadSubject();
  for (const name of [".git", ".GIT", ".git.", ".git. ", ".git::$INDEX_ALLOCATION", ".git:$I30:$INDEX_ALLOCATION", ".git::$DATA", "GIT~1", "git~1."]) {
    assert.equal(isGitName(name), true, name);
  }
  for (const name of ["git~10", ".gitignore", ".git x", "git", ".github"]) {
    assert.equal(isGitName(name), false, name);
  }
  assert.match(validateUploadFileNames([".git"]), /\.git/);
  assert.match(validateUploadFileNames(["GIT~1"]), /GIT~1/);
  if (process.platform === "win32") assert.match(validateUploadFileNames(["note.txt:hidden"]), /Invalid file name/);

  const root = path.resolve("/projects/app");
  const roots = new Set([path.resolve("/projects"), root]);
  assert.equal(isInsideGitDirectory(path.join(root, ".git", "hooks"), roots), true);
  assert.equal(isInsideGitDirectory(path.join(root, "GIT~1"), roots), true);
  assert.equal(isInsideGitDirectory(path.join(root, "src", ".Git", "x"), roots), true);
  assert.equal(isInsideGitDirectory(path.join(root, "src"), roots), false);
  assert.equal(isInsideGitDirectory(root, roots), false);
});
