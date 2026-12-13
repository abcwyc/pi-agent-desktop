import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { refractor } from "refractor/core";

const jiti = createJiti(import.meta.url);
const { fileLanguage, loadPrismLanguage, prismLanguageName, prismLanguageReady } = await jiti.import("./prism-languages.ts");
const { PRISM_LANGUAGE_ALIASES, PRISM_LANGUAGE_MODULES } = await jiti.import("./prism-language-table.ts");

test("a fence loads its own language into the core PrismLight renders with, and only that", async () => {
  // PrismLight (react-syntax-highlighter/dist/esm/prism-light) highlights with refractor/core.
  assert.equal(refractor.registered("typescript"), false);
  assert.equal(prismLanguageReady("ts"), false);
  assert.equal(prismLanguageReady(undefined), true, "no language: plain text");
  assert.equal(prismLanguageReady("text"), true);
  assert.equal(prismLanguageReady("plaintext"), true);
  assert.equal(prismLanguageReady("not-a-language"), true, "a name Prism lacks renders as text at once");

  const first = loadPrismLanguage("ts");
  assert.equal(loadPrismLanguage("typescript"), first, "one load per module, by any of its names");
  await first;
  assert.equal(prismLanguageReady("ts"), true);
  assert.equal(prismLanguageReady("typescript"), true);
  assert.equal(refractor.registered("javascript"), true, "with the language it builds on");
  assert.equal(refractor.registered("python"), false, "and nothing else");
  const tree = refractor.highlight("const a: number = 1;", "ts");
  assert.ok(tree.children.some((node) => node.type === "element"), "ts is tokenized");

  for (const name of ["tsx", "bash", "sh", "shell", "python", "py", "json", "yaml", "yml", "css", "html", "xml", "svg", "diff", "rust", "go", "dockerfile"]) {
    await loadPrismLanguage(name);
    assert.equal(refractor.registered(name), true, `${name} is registered`);
  }
});

// Issue #300: a fence in any language Prism ships highlights, not only the 29
// the fork used to bundle. Names Prism lacks stay plain text.
test("hardware, science and scripting fences resolve and highlight", async () => {
  const fences = [
    "verilog", "vhdl", "matlab", "fortran", "julia", "lua", "dart", "scala", "latex", "cmake",
    "nginx", "protobuf", "haskell", "elixir", "clojure", "zig", "nim", "ocaml", "groovy", "nasm",
    "tcl", "awk", "scheme", "prolog", "solidity", "mathematica", "r", "perl", "nix", "objectivec",
  ];
  for (const fence of fences) {
    const name = prismLanguageName(fence);
    assert.notEqual(name, "text", `${fence} has a Prism language`);
    await loadPrismLanguage(fence);
    assert.equal(prismLanguageReady(fence), true, `${fence} is ready`);
    assert.equal(refractor.registered(name), true, `${fence} registers ${name}`);
  }
  assert.ok(refractor.highlight("module top; endmodule", "verilog").children.some((node) => node.type === "element"));
});

test("fork spellings map to the language that registers them, case-insensitively", async () => {
  const spellings = {
    zsh: "bash", h: "c", "c++": "cpp", "c#": "csharp", golang: "go", gql: "graphql", terraform: "hcl",
    jsonc: "json", jsonl: "json", ps1: "powershell", patch: "diff", rst: "rest", Python: "python", TS: "ts",
  };
  for (const [spelling, name] of Object.entries(spellings)) {
    assert.equal(prismLanguageName(spelling), name, spelling);
    await loadPrismLanguage(spelling);
    assert.equal(refractor.registered(name), true, `${spelling} highlights as ${name}`);
  }
  for (const plain of [undefined, "", "text", "txt", "plaintext", "not-a-language"]) {
    assert.equal(prismLanguageName(plain), "text", String(plain));
  }
});

test("each fork spelling points at a module and shadows no Prism name", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("./prism-languages.ts", import.meta.url), "utf8");
  const block = /const FENCE_ALIASES[^=]*= \{([\s\S]*?)\n\};/.exec(source)?.[1];
  assert.ok(block);
  for (const [, key, target] of block.matchAll(/^\s*"?([^":\s]+)"?: "([^"]+)",$/gm)) {
    assert.ok(Object.hasOwn(PRISM_LANGUAGE_MODULES, target), `${key} → ${target} is a module`);
    assert.ok(!Object.hasOwn(PRISM_LANGUAGE_MODULES, key) && !Object.hasOwn(PRISM_LANGUAGE_ALIASES, key), `${key} is not already a Prism name`);
  }
});

// The table matches the installed refractor: every language module that names a
// language, and every other name a module adds, found by registering each module
// after the ones it imports. Run in a child process, whose refractor starts empty.
test("the language table matches the installed refractor", () => {
  const derive = `
    const require = createRequire(${JSON.stringify(join(process.cwd(), "package.json"))});
    const langDir = join(dirname(require.resolve("refractor/core")), "../lang");
    const { refractor } = await import(pathToFileURL(require.resolve("refractor/core")).href);
    const files = readdirSync(langDir).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3));
    const deps = new Map(files.map((n) => [n, [...readFileSync(join(langDir, n + ".js"), "utf8").matchAll(/^import \\w+ from '\\.\\/([\\w-]+)\\.js'$/gm)].map((m) => m[1])]));
    const owner = new Map();
    const done = new Set();
    async function visit(n) {
      if (done.has(n)) return;
      done.add(n);
      for (const d of deps.get(n)) await visit(d);
      const before = new Set(refractor.listLanguages());
      refractor.register((await import(pathToFileURL(join(langDir, n + ".js")).href)).default);
      for (const name of refractor.listLanguages()) if (!before.has(name) && !owner.has(name)) owner.set(name, n);
    }
    for (const n of files) await visit(n);
    console.log(JSON.stringify([...owner]));
  `;
  const imports = `import { readdirSync, readFileSync } from "node:fs"; import { createRequire } from "node:module"; import { dirname, join } from "node:path"; import { pathToFileURL } from "node:url";`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `${imports}\n${derive}`], { encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);
  const owner = new Map(JSON.parse(child.stdout));
  const modules = [...new Set(owner.values())].sort();
  assert.deepEqual(Object.keys(PRISM_LANGUAGE_MODULES).sort(), modules, "a loader for every module that names a language");
  const aliases = Object.fromEntries([...owner].filter(([name, module]) => name !== module).sort(([a], [b]) => a.localeCompare(b)));
  assert.deepEqual({ ...PRISM_LANGUAGE_ALIASES }, aliases, "each other name maps to the module that registers it");
});

// The file viewer names a file's language from its path, with the table code
// fences use; the files API sends none (#307).
test("a file's extension or name gives the language the old files-API table did, and more", async () => {
  const expected = {
    // What the files API's own table used to answer.
    "a.ts": "typescript", "a.tsx": "tsx", "a.mts": "typescript", "a.js": "javascript", "a.jsx": "jsx", "a.cjs": "javascript",
    "a.py": "python", "a.rb": "ruby", "a.php": "php", "a.lua": "lua", "a.pl": "perl", "analysis.R": "r",
    "a.go": "go", "a.rs": "rust", "a.java": "java", "a.kt": "kotlin", "a.kts": "kotlin", "a.swift": "swift",
    "a.scala": "scala", "a.groovy": "groovy", "a.dart": "dart", "a.zig": "zig",
    "a.c": "c", "a.cpp": "cpp", "a.h": "c", "a.hpp": "cpp", "a.cs": "csharp", "a.mm": "objectivec",
    "a.cc": "cpp", "a.cxx": "cpp", "a.hh": "cpp", "a.hxx": "cpp", "boot.asm": "nasm", "a.nasm": "nasm",
    "counter.v": "verilog", "defines.vh": "verilog", "counter.SV": "verilog", "defines.svh": "verilog",
    "counter.vhd": "vhdl", "counter.vhdl": "vhdl", "build.tcl": "tcl", "constraints.sdc": "tcl", "pins.xdc": "tcl",
    "solve.jl": "julia", "a.erl": "erlang", "a.hrl": "erlang", "a.elm": "elm", "a.nim": "nim", "a.rkt": "racket",
    "a.lisp": "lisp", "init.el": "lisp", "a.scm": "scheme", "a.fsx": "fsharp", "Token.sol": "solidity",
    "a.ex": "elixir", "a.exs": "elixir", "a.hs": "haskell", "a.ml": "ocaml", "a.clj": "clojure", "a.nix": "nix",
    "page.html": "html", "page.htm": "html", "App.vue": "markup", "App.svelte": "markup", "App.astro": "markup",
    "a.css": "css", "a.scss": "scss", "a.sass": "sass", "a.less": "less",
    "a.json": "json", "a.jsonl": "json", "settings.jsonc": "json", "a.json5": "json5", "data.csv": "csv", "server.log": "log",
    "a.yaml": "yaml", "a.yml": "yaml", "a.toml": "toml", "a.ini": "ini", "a.cfg": "ini", "a.properties": "properties",
    "a.xml": "xml", "notes.md": "markdown", "notes.mdx": "markdown", "paper.tex": "latex",
    "a.sh": "bash", "a.bash": "bash", "a.zsh": "bash", "a.fish": "bash",
    "a.ps1": "powershell", "a.psm1": "powershell", "a.bat": "batch", "a.cmd": "batch",
    "a.sql": "sql", "a.graphql": "graphql", "a.gql": "graphql", "a.proto": "protobuf",
    "a.dockerfile": "docker", "deps.cmake": "cmake", "rules.mk": "makefile", "main.tf": "hcl", "a.hcl": "hcl",
    "a.diff": "diff", "a.patch": "diff", "notes.txt": "text",
    "Dockerfile": "docker", "Dockerfile.dev": "docker", "Makefile": "makefile", "GNUmakefile": "makefile",
    "CMakeLists.txt": "cmake", ".env": "bash", ".env.local": "bash", "C:\\repo\\src\\lib.rs": "rust",
    // Prism's own grammar is now reached where the old table borrowed one.
    "build.gradle": "gradle", ".gitignore": "ignore",
    // And every language Prism names by its extension, which the old table never listed.
    "Main.purs": "purescript", "sketch.ino": "arduino", "a.sas": "sas", "a.adoc": "asciidoc",
    // Ambiguous or not what the fence of that name means: plain.
    "plot.m": "text", "nginx.conf": "text", "LICENSE": "text", "go": "text", "notes.unknownext": "text",
  };
  for (const [name, language] of Object.entries(expected)) assert.equal(fileLanguage(name), language, name);
});

test("every language a file gets highlights, and only pages and Markdown open a Preview", async () => {
  const names = [...Object.keys(PRISM_LANGUAGE_MODULES), ...Object.keys(PRISM_LANGUAGE_ALIASES)]
    .map((name) => `sample.${name}`)
    .concat(["a.vh", "a.sdc", "a.mdx", "a.htm", "App.vue", "a.fish", "a.psm1", "Dockerfile", "Makefile", ".env.local"]);
  const preview = [];
  for (const name of names) {
    const language = fileLanguage(name);
    if (language === "html" || language === "markdown") preview.push(name);
    if (language === "text") continue;
    await loadPrismLanguage(language);
    assert.equal(refractor.registered(prismLanguageName(language)), true, `${name}: ${language}`);
  }
  assert.deepEqual(preview.sort(), ["a.htm", "a.mdx", "sample.html", "sample.markdown", "sample.md"]);
});

test("a .v file is Verilog, not the V language Prism names v", async () => {
  await loadPrismLanguage(fileLanguage("counter.v"));
  const tree = JSON.stringify(refractor.highlight("module counter; endmodule\n", prismLanguageName(fileLanguage("counter.v"))));
  assert.match(tree, /"className":\["token","keyword"\]\},"children":\[\{"type":"text","value":"module"/);
  assert.equal(prismLanguageName("v"), "v", "a `v` fence is still V");
});
