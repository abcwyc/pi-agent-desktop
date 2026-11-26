import assert from "node:assert/strict";
import test from "node:test";

test("sandbox aliases accept only absolute local paths and decode filenames once", async () => {
  const { normalizeSandboxFileHref, resolveLocalFileHref } = await loadSubject();
  const href = "sandbox:/home/me/project/report%20%E5%8C%97.csv";
  assert.equal(normalizeSandboxFileHref(href), "/home/me/project/report%20%E5%8C%97.csv");
  assert.equal(resolveLocalFileHref(href, "/home/me/project"), "/home/me/project/report 北.csv");
  assert.equal(resolveLocalFileHref("SANDBOX:/tmp/C%23/report%2520.csv"), "/tmp/C#/report%20.csv");
  for (const bad of ["sandbox://evil.example/file", "sandbox:relative.csv", "sandbox:/%2Fevil.example/file", "sandbox:/%5Cevil.example/file", "sandbox:/\t/evil.example/file", "sandbox:/\n/evil.example/file", "sandbox:/%09/evil.example/file", "sandbox:/%0A/evil.example/file"]) {
    assert.equal(normalizeSandboxFileHref(bad), "");
    assert.equal(resolveLocalFileHref(bad, "/home/me/project"), null);
    // The final URL must not become remote after browser whitespace stripping.
    const transformed = normalizeSandboxFileHref(bad);
    if (transformed) assert.equal(new URL(transformed, "http://127.0.0.1:30141").origin, "http://127.0.0.1:30141");
  }
  assert.equal(normalizeSandboxFileHref("https://example.com/file.csv"), "https://example.com/file.csv");
});

async function loadSubject() {
  return import("./file-links.ts");
}

test("opens local files for plain, Command, and Ctrl left clicks", async () => {
  const { shouldOpenLocalFileInApp } = await loadSubject();
  const click = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  };

  assert.equal(shouldOpenLocalFileInApp(click), true);
  assert.equal(shouldOpenLocalFileInApp({ ...click, metaKey: true }), true);
  assert.equal(shouldOpenLocalFileInApp({ ...click, ctrlKey: true }), true);
});

test("leaves secondary modified and non-left clicks to the browser", async () => {
  const { shouldOpenLocalFileInApp } = await loadSubject();
  const click = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  };

  assert.equal(shouldOpenLocalFileInApp({ ...click, shiftKey: true }), false);
  assert.equal(shouldOpenLocalFileInApp({ ...click, altKey: true }), false);
  assert.equal(shouldOpenLocalFileInApp({ ...click, button: 1 }), false);
  assert.equal(shouldOpenLocalFileInApp({ ...click, defaultPrevented: true }), false);
});

test("resolves absolute markdown file links and strips line suffixes", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref(
      "/home/me/project/components/MarkdownBody.tsx:36",
      "/home/me/project",
    ),
    "/home/me/project/components/MarkdownBody.tsx",
  );
});

test("resolves absolute file links outside cwd", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref(
      "/home/me/.codex/config.toml:12",
      "/home/me/project",
    ),
    "/home/me/.codex/config.toml",
  );
});

test("resolves a bare file name with a line suffix, which reads as a URL scheme", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  for (const href of ["README.md:10", "AppShell.tsx:42:7", "app.ts:10-20", "app.ts:42#L42"]) {
    const name = href.slice(0, href.indexOf(":"));
    assert.equal(resolveLocalFileHref(href, "/home/me/project"), `/home/me/project/${name}`, href);
    assert.equal(resolveLocalFileHref(href, "C:/work/project"), `C:/work/project/${name}`, href);
  }
  // Real schemes stay links: no extension before the colon, or more than numbers after it.
  for (const href of ["mailto:me@example.com", "localhost:3000", "vscode:extension/x", "example.app:open", "web.app:42/path"]) {
    assert.equal(resolveLocalFileHref(href, "/home/me/project"), null, href);
  }
});

test("resolves relative markdown file links against cwd", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref("components/AppShell.tsx#L42", "/home/me/project"),
    "/home/me/project/components/AppShell.tsx",
  );
});

test("does not let relative links escape cwd", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref("../outside.md", "/home/me/project"),
    null,
  );
});

test("resolves preview links from the file directory within the project root", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref("../file.js", "/home/me/project/docs/nested", "/home/me/project"),
    "/home/me/project/docs/file.js",
  );
  assert.equal(
    resolveLocalFileHref("../../../outside.js", "/home/me/project/docs/nested", "/home/me/project"),
    null,
  );
});

test("does not treat app or external URLs as file links", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(resolveLocalFileHref("/api/files/home/me/project/a.ts", "/home/me/project"), null);
  assert.equal(resolveLocalFileHref("https://example.com/a.ts", "/home/me/project"), null);
  assert.equal(resolveLocalFileHref("ftp://example.com/a.ts", "/home/me/project"), null);
  assert.equal(resolveLocalFileHref("//example.com/a.ts", "/home/me/project"), null);
});

test("decodes file URL paths once after parsing URL delimiters", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  for (const [href, expected] of [
    ["file:///home/me/project/C%23/report.html", "/home/me/project/C#/report.html"],
    ["file:///home/me/project/report%3F.html", "/home/me/project/report?.html"],
    ["file:///home/me/project/report%2520.html", "/home/me/project/report%20.html"],
    ["file:///home/me/project/report%20one.html?raw=1#L10", "/home/me/project/report one.html"],
    ["file:///C:/Users/me/C%23/report%2520.html", "C:/Users/me/C#/report%20.html"],
    ["file://server/share/C%23/report%2520.html", "//server/share/C#/report%20.html"],
  ]) {
    assert.equal(resolveLocalFileHref(href, "/home/me/project"), expected, href);
  }
});

test("resolves Windows file URLs without a synthetic leading slash", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref("file:///C:/Users/me/project/file.txt:10", "C:/Users/me/project"),
    "C:/Users/me/project/file.txt",
  );
});

test("resolves UNC file URLs and backslash UNC paths", async () => {
  const { resolveLocalFileHref } = await loadSubject();

  assert.equal(
    resolveLocalFileHref("file://server/share/project/file.txt", "/home/me/project"),
    "//server/share/project/file.txt",
  );
  assert.equal(
    resolveLocalFileHref("\\\\server\\share\\project\\file.txt", "/home/me/project"),
    "//server/share/project/file.txt",
  );
});

test("reads the PDF page fragment from markdown links", async () => {
  const { parsePdfPageFragment } = await loadSubject();

  assert.equal(parsePdfPageFragment("/api/files/report.pdf?type=read#page=12"), 12);
  assert.equal(parsePdfPageFragment("file:///home/me/report.pdf#page=7"), 7);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#PAGE=3"), 3);
});

test("ignores fragments that are not a PDF page selector", async () => {
  const { parsePdfPageFragment } = await loadSubject();

  assert.equal(parsePdfPageFragment(undefined), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf"), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#L42"), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#page=0"), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#page=-1"), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#page=abc"), null);
  assert.equal(parsePdfPageFragment("/home/me/report.pdf#page=12&zoom=100"), null);
});

test("`..` stops at a drive or UNC share root instead of removing it", async () => {
  const { resolveLocalFileHref, resolveLocalFilePath } = await loadSubject();
  assert.equal(resolveLocalFileHref("C:/../../etc/passwd", "C:\\Users\\me"), "C:/etc/passwd");
  assert.equal(resolveLocalFilePath("..", "C:\\"), "C:/");
  assert.equal(resolveLocalFilePath("../../x", "\\\\host\\share\\dir"), "//host/share/x");
});
