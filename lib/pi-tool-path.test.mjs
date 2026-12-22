import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { createReadTool, createWriteTool } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { resolvePiToolPath } = await jiti.import("./pi-tool-path.ts");
const { chatFolderToolBlockReason } = await jiti.import("./chat-workspace-policy.ts");

const root = realpathSync(await mkdtemp(path.join(tmpdir(), "pi-tool-path-")));
after(() => rm(root, { recursive: true, force: true }));
const folder = path.join(root, "chat");
await mkdir(folder);

test("a write lands where the resolver says, for every way to spell a path", async () => {
  const write = createWriteTool(folder);
  const cases = [
    "plain.md",
    "@at.md",
    "@types/global.d.ts",
    " lead.md",
    "会議　メモ.md",
    path.join(root, "absolute.md"),
    pathToFileURL(path.join(root, "by url.md")).href,
  ];
  for (const [index, raw] of cases.entries()) {
    const target = resolvePiToolPath(raw, folder, "write");
    assert.equal(existsSync(target), false, raw);
    await write.execute(String(index), { path: raw, content: raw });
    assert.equal(await readFile(target, "utf8"), raw, raw);
  }
});

test("a read opens the spelling the resolver picks", async () => {
  const read = createReadTool(folder);
  await writeFile(path.join(folder, "a b.md"), "plain space");
  await writeFile(path.join(folder, "it\u2019s.md"), "curly");
  await writeFile(path.join(folder, "Shot 1\u202FPM.md"), "narrow");
  const cases = [
    ["a\u3000b.md", "plain space"],
    ["it's.md", "curly"],
    ["Shot 1 PM.md", "narrow"],
    [pathToFileURL(path.join(folder, "it's.md")).href, "curly"],
  ];
  for (const [raw, content] of cases) {
    assert.equal(await readFile(resolvePiToolPath(raw, folder, "existing"), "utf8"), content, raw);
    const result = await read.execute("r", { path: raw });
    assert.match(result.content[0].text, new RegExp(content), raw);
  }
});

test("a chat's file tools cannot leave the folder by file URL or a leading @", async () => {
  const outside = path.join(root, "outside.txt");
  await writeFile(outside, "private");
  const url = pathToFileURL(outside).href;
  for (const [tool, input] of [
    ["write", { path: url, content: "x" }],
    ["edit", { path: url, edits: [] }],
    ["read", { path: url }],
    ["ls", { path: pathToFileURL(root).href }],
    ["grep", { path: pathToFileURL(root).href, pattern: "x" }],
    ["find", { path: pathToFileURL(root).href, pattern: "*" }],
    ["write", { path: "file://%", content: "x" }],
    // Dropping the "@" would make this the absolute path of a file in the folder.
    ["write", { path: `@/../../${path.relative(path.parse(folder).root, folder).split(path.sep).join("/")}/x`, content: "x" }],
  ]) {
    assert.notEqual(chatFolderToolBlockReason(tool, input, folder, []), null, `${tool} ${input.path}`);
  }
  assert.equal(chatFolderToolBlockReason("write", { path: pathToFileURL(path.join(folder, "in.md")).href, content: "x" }, folder, []), null);
  assert.equal(chatFolderToolBlockReason("write", { path: "@types/x.d.ts", content: "x" }, folder, []), null);
});
