// Code fences and the file viewer highlight with react-syntax-highlighter's
// core-only `PrismLight` (lib/syntax-highlighting.ts). Every Prism language
// refractor ships (~300, lib/prism-language-table.ts) is reachable, but each one
// loads as a chunk of its own the first time a highlighter needs it: the bundle
// carries none up front, and one language registers in about 1 ms. A language
// registers the ones it builds on (tsx: jsx and typescript) into the same core
// instance PrismLight renders with. Ported from upstream pi-web (#1861); the
// fork adds the extra spellings in FENCE_ALIASES (issue #300), and the file
// viewer names a file's language here too, from its path (fileLanguage, #307).

import { refractor } from "refractor/core";
import { PRISM_LANGUAGE_ALIASES, PRISM_LANGUAGE_MODULES } from "./prism-language-table";

/**
 * Fence spellings and file extensions Prism does not register itself, mapped to
 * a module of PRISM_LANGUAGE_MODULES. Prism's own aliases (sh, py, ts, yml, …)
 * are in PRISM_LANGUAGE_ALIASES and need no entry here.
 */
const FENCE_ALIASES: Record<string, string> = {
  zsh: "bash",
  console: "shell-session",
  h: "c",
  hpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  "c#": "csharp",
  "f#": "fsharp",
  fs: "fsharp",
  golang: "go",
  gql: "graphql",
  terraform: "hcl",
  tf: "hcl",
  jsonc: "json",
  jsonl: "json",
  ndjson: "json",
  ps1: "powershell",
  pwsh: "powershell",
  patch: "diff",
  rst: "rest",
  "objective-c": "objectivec",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  mts: "typescript",
  cts: "typescript",
  sv: "verilog",
  systemverilog: "verilog",
  vhd: "vhdl",
  jl: "julia",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  clj: "clojure",
  ml: "ocaml",
  asm: "nasm",
  proto: "protobuf",
  bat: "batch",
  cmd: "batch",
  conf: "ini",
  cfg: "ini",
  gnumakefile: "makefile",
  mk: "makefile",
  // Extensions a fence may also be tagged with.
  rs: "rust",
  pl: "perl",
  mm: "objectivec",
  hh: "cpp",
  hxx: "cpp",
  vh: "verilog",
  svh: "verilog",
  // Synopsys/Xilinx timing and pin constraints are Tcl.
  sdc: "tcl",
  xdc: "tcl",
  hrl: "erlang",
  el: "lisp",
  scm: "scheme",
  fsx: "fsharp",
  fish: "bash",
  psm1: "powershell",
  env: "bash",
};

/** Names that mean "no highlighting" rather than a language Prism lacks. */
const PLAIN_TEXT = new Set(["", "text", "txt", "plaintext", "plain", "none"]);

/** The module that registers `name`; undefined for plain text or a name Prism lacks. */
function moduleOf(name: string): string | undefined {
  if (Object.hasOwn(PRISM_LANGUAGE_MODULES, name)) return name;
  if (Object.hasOwn(PRISM_LANGUAGE_ALIASES, name)) return PRISM_LANGUAGE_ALIASES[name];
  if (Object.hasOwn(FENCE_ALIASES, name)) return FENCE_ALIASES[name];
  return undefined;
}

function normalize(lang: string | undefined): string {
  return (lang ?? "").trim().toLowerCase();
}

/**
 * The name to hand PrismLight for `lang` (a fence tag or files-API language):
 * Prism's own name or alias as written, the module name for a fork spelling,
 * or "text" for plain text and names Prism lacks.
 */
export function prismLanguageName(lang: string | undefined): string {
  const name = normalize(lang);
  if (PLAIN_TEXT.has(name)) return "text";
  if (Object.hasOwn(PRISM_LANGUAGE_MODULES, name) || Object.hasOwn(PRISM_LANGUAGE_ALIASES, name)) return name;
  return FENCE_ALIASES[name] ?? "text";
}

const loaded = new Set<string>();
const loads = new Map<string, Promise<void>>();

/**
 * True when a highlighter can render `lang` as it will stay: its language is
 * registered, or it is plain text, or a name Prism lacks (shown as text).
 */
export function prismLanguageReady(lang: string | undefined): boolean {
  const name = prismLanguageName(lang);
  if (name === "text" || refractor.registered(name)) return true;
  const source = moduleOf(name);
  return source === undefined || loaded.has(source);
}

/** Registers the language `lang` names once; a failed chunk load may be retried. */
export function loadPrismLanguage(lang: string | undefined): Promise<void> {
  if (prismLanguageReady(lang)) return Promise.resolve();
  const source = moduleOf(prismLanguageName(lang))!;
  let loading = loads.get(source);
  if (!loading) {
    loading = PRISM_LANGUAGE_MODULES[source]().then(
      ({ default: syntax }) => {
        refractor.register(syntax);
        loaded.add(source);
      },
      (error: unknown) => {
        loads.delete(source);
        throw error;
      },
    );
    loads.set(source, loading);
  }
  return loading;
}

/**
 * Extensions whose files mean something other than the fence of that name, or
 * that FileViewer treats specially. "html" and "markdown" turn on its Preview,
 * so templates that are not pages take "markup".
 */
const FILE_EXTENSION_LANGUAGES: Record<string, string> = {
  // Prism's "v" is the V language; a .v file is Verilog.
  v: "verilog",
  // Objective-C and MATLAB both use .m, and either grammar miscolors the other.
  m: "text",
  // nginx, Apache and tmux configs are not INI (a `conf` fence still is).
  conf: "text",
  html: "html", htm: "html", md: "markdown", mdx: "markdown", markdown: "markdown",
  vue: "markup", svelte: "markup", astro: "markup",
  // Prism files XML under markup; the viewer's status line says xml.
  xml: "xml",
};

/** Whole file names (lowercased) that carry their language without an extension. */
const FILE_NAME_LANGUAGES: Record<string, string> = {
  dockerfile: "docker",
  makefile: "makefile",
  gnumakefile: "makefile",
  "cmakelists.txt": "cmake",
  ".env": "bash",
};

/**
 * The language FileViewer shows a file in, from its path: a Prism module name
 * (or "html", "markdown", "xml"), or "text". The files API sends no language,
 * so this is the only table, and it reaches every language Prism ships.
 */
export function fileLanguage(filePath: string): string {
  const base = (filePath.split(/[\\/]/).pop() ?? "").toLowerCase();
  if (Object.hasOwn(FILE_NAME_LANGUAGES, base)) return FILE_NAME_LANGUAGES[base];
  if (base.startsWith("dockerfile.")) return "docker";
  if (base.startsWith(".env.")) return "bash";
  const dot = base.lastIndexOf(".");
  // A name without an extension is not a language, even one spelled like it.
  if (dot < 0) return "text";
  const ext = base.slice(dot + 1);
  if (Object.hasOwn(FILE_EXTENSION_LANGUAGES, ext)) return FILE_EXTENSION_LANGUAGES[ext];
  return moduleOf(prismLanguageName(ext)) ?? "text";
}
