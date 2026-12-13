import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { createJiti } from "jiti";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-files-read-")));
process.env.PI_CODING_AGENT_DIR = path.join(root, "agent");
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { GET } = await jiti.import("./[...path]/route.ts");
const { allowFileRoot } = await jiti.import("../../../lib/allowed-roots.ts");
allowFileRoot(root);

async function readJson(name, content = "x\n", type = "read") {
  const filePath = path.join(root, name);
  fs.writeFileSync(filePath, content);
  const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  const response = await GET(
    new NextRequest(`http://localhost/api/files/x?type=${type}`),
    { params: Promise.resolve({ path: segments }) },
  );
  assert.equal(response.status, 200, name);
  return response.json();
}

// FileViewer names the language from the path, with the one table code fences
// use (fileLanguage in lib/prism-languages.ts); a second table here drifted (#307).
test("read and meta name no language", async () => {
  for (const name of ["counter.v", "App.tsx", "notes.md", "Dockerfile"]) {
    assert.equal(Object.hasOwn(await readJson(name), "language"), false, name);
    assert.equal(Object.hasOwn(await readJson(name, "x\n", "meta"), "language"), false, name);
  }
});

test("a binary file without a preview answers binary, never its bytes as text (#1401)", async () => {
  async function read(name, bytes) {
    const filePath = path.join(root, name);
    fs.writeFileSync(filePath, bytes);
    const segments = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
    return GET(
      new NextRequest("http://localhost/api/files/x?type=read"),
      { params: Promise.resolve({ path: segments }) },
    );
  }
  const zip = await (await read("archive.zip", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]))).json();
  assert.equal(zip.binary, true);
  assert.equal(zip.content, "");
  assert.equal(zip.size, 8);

  const text = await (await read("notes.unknownext", "plain\n")).json();
  assert.equal(text.binary, false);
  assert.equal(text.content, "plain\n");

  // Previewed media is streamed before any text sniffing.
  const png = await read("pixel.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]));
  assert.equal(png.headers.get("content-type"), "image/png");
});
