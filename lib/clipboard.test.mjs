import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

const root = join(import.meta.dirname, "..");

// copyText() rejects when the browser refuses (plain http on a LAN, say). Left
// unhandled, the rejection is reported as an app error (lib/telemetry/client.ts).
test("every copyText() call handles a refused copy", () => {
  const unhandled = [];
  let calls = 0;
  for (const dir of ["components", "hooks", "app"]) {
    for (const name of readdirSync(join(root, dir), { recursive: true })) {
      if (!/\.tsx?$/.test(name)) continue;
      const text = readFileSync(join(root, dir, name), "utf8");
      if (!text.includes("copyText(")) continue;
      const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node) => {
        if (ts.isCallExpression(node) && node.expression.getText(file) === "copyText") {
          calls += 1;
          let handled = false;
          let current = node;
          while (ts.isPropertyAccessExpression(current.parent) && ts.isCallExpression(current.parent.parent)) {
            const method = current.parent.name.text;
            current = current.parent.parent;
            if (method === "catch" || (method === "then" && current.arguments.length > 1)) handled = true;
          }
          if (!handled) unhandled.push(`${dir}/${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
  }
  assert.ok(calls >= 12, `found only ${calls} calls`);
  assert.deepEqual(unhandled, []);
});

// A lazy chunk is fetched from the packaged server, which can be busy for half a
// minute after a start: the first copy and the title bar's buttons hung on it (#373).
test("copy and the window controls load no chunk on first use", () => {
  for (const [name, specifier] of [
    ["lib/clipboard.ts", "@tauri-apps/plugin-clipboard-manager"],
    ["lib/desktop-window.ts", "@tauri-apps/api/window"],
  ]) {
    const text = readFileSync(join(root, name), "utf8");
    assert.doesNotMatch(text, /\bimport\(/, name);
    assert.ok(text.includes(`from "${specifier}"`), `${name} imports ${specifier} statically`);
  }
});
