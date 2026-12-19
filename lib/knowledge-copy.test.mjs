import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, stat, rm, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const { createMirror, synchronize, saveOrigin, findMirror } = await createJiti(import.meta.url).import("./knowledge-copy.ts");

test("private copies preserve the source, reuse unchanged files and roll back a failed update", async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "pi-knowledge-copy-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const original = join(temp, "手册");
  const storage = join(temp, "profile");
  await mkdir(original);
  const mirror = await createMirror(storage, original);
  const source = name => join(original, name);
  const copy = name => join(mirror.content, name);
  const files = async () => Promise.all((await readdir(original)).map(async name => {
    const path = source(name);
    const { dev, ino, size, ctimeMs } = await stat(path);
    return { path, device: dev, inode: ino, size, ctimeMs };
  }));
  const signal = new AbortController().signal;
  await writeFile(source("文件.md"), "initial");
  await writeFile(source("keep"), "keep");
  await writeFile(source("old"), "old");
  await synchronize(mirror, await files(), signal, async () => {});
  await saveOrigin(mirror, "test-id");
  assert.deepEqual(await findMirror(storage, mirror.content, "test-id"), mirror);
  await assert.rejects(findMirror(storage, mirror.content, "other-id"), /sync/);
  assert.equal(await findMirror(storage, original, "test-id"), undefined);
  const kept = await stat(copy("keep"));
  assert.notEqual(kept.ino, (await stat(source("keep"))).ino);
  await writeFile(source("文件.md"), "changed");
  await writeFile(source("new"), "new");
  await rm(source("old"));
  await assert.rejects(synchronize(mirror, await files(), signal, async () => {
    assert.equal(await readFile(copy("文件.md"), "utf8"), "changed");
    throw new Error("offline");
  }), /offline/);
  assert.equal(await readFile(copy("文件.md"), "utf8"), "initial");
  assert.equal(await readFile(copy("old"), "utf8"), "old");
  await synchronize(mirror, await files(), signal, async () => {});
  const reused = await stat(copy("keep"));
  assert.ok(reused.ino === kept.ino || Math.abs(reused.mtimeMs - kept.mtimeMs) < 2);
  assert.equal(await readFile(copy("new"), "utf8"), "new");
  await assert.rejects(stat(copy("old")), { code: "ENOENT" });
  const stale = await files();
  await writeFile(source("new"), "new version");
  await assert.rejects(synchronize(mirror, stale, signal, async () => {}), /sync/);
  assert.equal(await readFile(copy("new"), "utf8"), "new");
  await rm(mirror.root, { recursive: true });
  assert.equal(await readFile(source("new"), "utf8"), "new version");
});
