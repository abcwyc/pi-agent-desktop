// Source checks for AGENTS.md hard rules that no behavioural test can reach:
// each one pins a shape a later edit or upstream merge could silently undo.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(rootDir, path), "utf8");

/** Drops comments so a rule's own explanation never trips it. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(join(rootDir, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function homedirCalls(source) {
  return stripComments(source).match(/\bhomedir\s*\(/g) ?? [];
}

test("session modules reach the home directory only through userHome()", () => {
  // Next's file tracer folds a literal homedir() inside an fs call to a constant
  // and globs the whole user profile at build time; on Windows that fails the
  // release build (lib/user-home.ts has the diagnosis).
  const files = readdirSync(join(rootDir, "lib"))
    .filter((name) => /^session.*\.ts$/.test(name) && !name.includes(".test."))
    .map((name) => join("lib", name));
  assert.ok(files.length > 10, "the session module glob found nothing: update this test");
  const offenders = files.filter((path) => homedirCalls(read(path)).length > 0);
  assert.deepEqual(offenders, [], "call userHome() from lib/user-home.ts instead of homedir()");
});

function thinkingLevelStateWrites(source) {
  return stripComments(source).match(/\bstate\.thinkingLevel\s*=(?!=)/g) ?? [];
}

test("no code writes agent.state.thinkingLevel directly", () => {
  // pi's setThinkingLevel() clamps to the model's levels and emits the change;
  // a direct state write (the old manual DeepSeek xhigh clamp) bypasses both.
  const offenders = ["lib", "hooks", "components", "app"]
    .flatMap(sourceFiles)
    .filter((path) => thinkingLevelStateWrites(read(path)).length > 0);
  assert.deepEqual(offenders, [], "call session.setThinkingLevel() instead");
});

function windowStateFlags(rust) {
  const call = stripComments(rust).match(/\.with_state_flags\(([\s\S]*?)\)\s*\.build\(\)/);
  if (!call) return null;
  return [...call[1].matchAll(/StateFlags::(\w+)/g)].map((m) => m[1]).sort();
}

test("the window-state plugin restores size, position and maximized only", () => {
  // VISIBLE would reopen a window the user hid to the tray before quitting;
  // DECORATIONS would fight the custom window chrome.
  assert.deepEqual(windowStateFlags(read("src-tauri/src/lib.rs")), ["MAXIMIZED", "POSITION", "SIZE"]);
});

test("the guards above catch the violations they exist for", () => {
  assert.equal(homedirCalls('readdir(join(homedir(), ".pi"))').length, 1);
  assert.equal(homedirCalls("// never call homedir() here").length, 0);
  assert.equal(thinkingLevelStateWrites('agent.state.thinkingLevel = "high";').length, 1);
  assert.equal(thinkingLevelStateWrites('if (agent.state.thinkingLevel === "high") {}').length, 0);
  assert.deepEqual(
    windowStateFlags(".with_state_flags(StateFlags::SIZE | StateFlags::VISIBLE)\n.build()"),
    ["SIZE", "VISIBLE"],
  );
});
