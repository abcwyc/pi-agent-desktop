import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { spawnSync } from "node:child_process";

import {
  RISK_ORDER,
  UNREGISTERED_RISK,
  classifyIncomingChanges,
  formatReport,
  readForkOwnership,
} from "./fork-ownership.mjs";
import { classifyDiff, expectedRisk, isMeasuredPath, isSecurityBoundary } from "./measure-fork-drift.mjs";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = await readForkOwnership();

test("the standalone classifier reports overlap on Windows and POSIX paths", () => {
  const result = spawnSync(process.execPath, [join(rootDir, "scripts/fork-ownership.mjs"), "classify", "-"], {
    input: "components/ChatInput.tsx\n", encoding: "utf8", cwd: rootDir,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /components\/ChatInput\.tsx/);
  assert.match(result.stdout, /Review each one for silent semantic conflicts/);
});

test("the standalone classifier reads the fork-touched list and flags unregistered files", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "fork-ownership-"));
  try {
    const touched = join(dir, "fork-touched.txt");
    await writeFile(touched, "lib/unregistered-fixture.ts\n");
    const run = (input) => spawnSync(
      process.execPath,
      [join(rootDir, "scripts/fork-ownership.mjs"), "classify", "-", "--fork-touched", touched],
      { input, encoding: "utf8", cwd: rootDir },
    );

    const flagged = run("lib/unregistered-fixture.ts\n");
    assert.equal(flagged.status, 0, flagged.stderr);
    assert.match(flagged.stdout, /\*\*lib\/unregistered-fixture\.ts\*\* \(risk: medium/);
    assert.match(flagged.stdout, /not registered in fork-ownership\.json/);

    const clean = run("lib/shell-words.ts\n");
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /Safe for unattended sync/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function exists(relativePath) {
  try {
    await access(join(rootDir, relativePath), constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

test("every drifted file entry is well formed", () => {
  const entries = Object.entries(manifest.driftedUpstreamFiles);
  assert.ok(entries.length > 0);

  for (const [path, entry] of entries) {
    assert.ok(RISK_ORDER.includes(entry.risk), `${path}: unknown risk "${entry.risk}"`);
    assert.equal(typeof entry.drift, "number", `${path}: drift must be a number`);
    assert.ok(entry.reason?.length > 20, `${path}: reason must explain the conflict mode`);
  }
});

test("every drifted file has a recorded disposition", () => {
  // New drift should force a decision — keep it and accept the review cost, or
  // remove it — rather than accumulating silently on the blocked list.
  const known = Object.keys(manifest.dispositions);
  assert.ok(known.length > 0, "the manifest must define its disposition vocabulary");

  for (const [path, entry] of Object.entries(manifest.driftedUpstreamFiles)) {
    assert.ok(
      known.includes(entry.disposition),
      `${path}: disposition must be one of ${known.join(", ")}, got ${entry.disposition}`,
    );
  }
});

test("the decision log is not empty", () => {
  // Records why the accepted files were accepted, so the call is not re-litigated
  // from scratch by whoever next reads a blocked sync PR.
  assert.ok(Array.isArray(manifest.decisionLog));
  assert.ok(manifest.decisionLog.length >= 3);
  for (const entry of manifest.decisionLog) {
    assert.match(entry, /^\d{4}-\d{2}-\d{2} — /, `decision log entries need a date: ${entry}`);
  }
});

test("drifted files still exist — stale entries would silently weaken the gate", async () => {
  for (const path of Object.keys(manifest.driftedUpstreamFiles)) {
    assert.ok(await exists(path), `${path} is listed as drifted but is missing from the tree`);
  }
});

test("fork-owned paths still exist", async () => {
  for (const path of manifest.forkOwnedPaths) {
    assert.ok(await exists(path), `${path} is listed as fork-owned but is missing from the tree`);
  }
});

test("the structurally rewritten files are all classified high risk", () => {
  // These carry rewritten JSX or code moved across files, where a clean merge
  // is the dangerous outcome rather than the safe one.
  for (const path of [
    "components/SessionSidebar.tsx",
    "components/AppShell.tsx",
  ]) {
    assert.equal(manifest.driftedUpstreamFiles[path]?.risk, "high", `${path} must stay high risk`);
  }
});

test("risk follows the declared structural-drift thresholds", () => {
  // Guards against someone downgrading a file's risk without actually
  // reverting the structural drift that earned it. Security-boundary files are
  // high whatever their drift.
  for (const [path, entry] of Object.entries(manifest.driftedUpstreamFiles)) {
    if (entry.structuralDrift === undefined) continue;
    const expected = expectedRisk(path, entry.structuralDrift, manifest);
    assert.equal(
      entry.risk,
      expected,
      `${path}: ${entry.structuralDrift} structural lines should be ${expected}, not ${entry.risk}`,
    );
  }
});

test("registered security-boundary files are high risk and say why", () => {
  // A one-line upstream change to file access, auth or origin checks can merge
  // cleanly and widen what the server exposes, so size does not lower these.
  const boundary = Object.entries(manifest.driftedUpstreamFiles).filter(([path]) =>
    isSecurityBoundary(path, manifest),
  );
  assert.ok(boundary.length > 0, "the security boundary must match registered files");
  for (const [path, entry] of boundary) {
    assert.equal(entry.risk, "high", `${path} is on the security boundary`);
    assert.match(entry.reason, /^Security boundary/, `${path}: reason must name the boundary`);
  }
  for (const path of ["app/api/files/[...path]/route.ts", "proxy.ts", "lib/path-security.ts", "lib/file-access.ts"]) {
    assert.equal(manifest.driftedUpstreamFiles[path]?.risk, "high", `${path} must be registered high`);
  }
});

test("measured source paths include root-level files and exclude tests", () => {
  for (const path of ["proxy.ts", "instrumentation-node.ts", "next.config.ts", "eslint.config.mjs", "bin/pi-web.js", "lib/rpc-manager.ts", "app/api/files/[...path]/route.ts"]) {
    assert.equal(isMeasuredPath(path), true, path);
  }
  for (const path of ["lib/rpc-manager.test.mjs", "hooks/__fixtures__/react-hook-shim.mjs", "README.md", "package.json", "e2e/run.mjs", "docs/agents/sessions.md"]) {
    assert.equal(isMeasuredPath(path), false, path);
  }
});

test("the hunk classifier separates restyling from structural change", () => {
  const diff = [
    "--- a/components/X.tsx",
    "+++ b/components/X.tsx",
    "@@ -1,3 +1,3 @@",
    '-      <div style={{ padding: 4 }}>',
    '+      <div className="x-row">',
    "-  color: \"#fff\",",
    "+  const next = items.filter(Boolean);",
    "+",
  ].join("\n");
  assert.deepEqual(classifyDiff(diff), { cosmetic: 3, structural: 1, total: 4 });
});

test("the upstream baseline names the merged release and its commit", () => {
  // measure-fork-drift.mjs falls back to this commit when the upstream remote is absent.
  assert.match(manifest.upstreamBaseline, /^v\d+\.\d+\.\d+@[0-9a-f]{7,40}(?:\s|$)/);
});

test("high and medium overlaps require review; low-only does not", () => {
  const high = classifyIncomingChanges(["components/SessionSidebar.tsx"], manifest, []);
  assert.equal(high.reviewRequired, true);
  assert.equal(high.highestRisk, "high");

  const medium = classifyIncomingChanges(["hooks/useTheme.ts"], manifest, []);
  assert.equal(medium.reviewRequired, true);
  assert.equal(medium.highestRisk, "medium");

  // BranchNavigator crossed into medium with the merged branch-locking work,
  // so the low example is a file still under the threshold.
  // Registered entries keep their own risk even when the fork-touched list
  // names them: being registered is what lets a low-risk file through.
  const low = classifyIncomingChanges(
    ["lib/directory-browser.ts"],
    manifest,
    ["lib/directory-browser.ts"],
  );
  assert.equal(low.reviewRequired, false);
  assert.equal(low.highestRisk, "low");
});

test("untouched and ignored files never trigger review", () => {
  const result = classifyIncomingChanges(
    ["app/api/plugins/route.ts", "lib/shell-words.ts", "package-lock.json", ""],
    manifest,
    ["package-lock.json", "components/desktop/DesktopTitleBar.tsx"],
  );
  assert.equal(result.reviewRequired, false);
  assert.equal(result.highestRisk, "none");
  assert.equal(result.overlaps.length, 0);
  assert.match(formatReport(result), /Safe for unattended sync/);
});

test("the real v0.8.0 -> v0.8.1 changeset would have demanded review", () => {
  // Regression anchor: this is what upstream actually shipped in one patch
  // release. Twelve of these files carry tracked fork drift (including the
  // editable outbox hook; only app/globals.css is byte-identical upstream), so the previous
  // push-straight-to-signed-release path was applying them unattended.
  // lib/directory-browser.ts is in both lists for a reason — v0.8.1 introduced
  // it, and its homedir() usage is what broke the Windows build.
  const result = classifyIncomingChanges(
    [
      "app/api/models/route.ts",
      "app/globals.css",
      "bin/pi-web.js",
      "components/AppShell.tsx",
      "components/ChatInput.tsx",
      "components/ChatWindow.tsx",
      "components/DirectoryPicker.tsx",
      "components/FileViewer.tsx",
      "components/MessageView.tsx",
      "components/SessionSidebar.tsx",
      "hooks/useAgentSession.ts",
      "lib/directory-browser.ts",
      "lib/rpc-manager.ts",
    ],
    manifest,
    [],
  );

  assert.equal(result.reviewRequired, true);
  assert.equal(result.highestRisk, "high");
  assert.equal(result.overlaps.length, 12);
  assert.equal(result.overlaps.find(entry => entry.path === "hooks/useAgentSession.ts")?.risk, "high");
  assert.equal(result.overlaps[0].risk, "high", "the riskiest overlap must be reported first");
  assert.match(formatReport(result), /silent semantic conflicts/);
});

test("an unregistered fork-touched file demands review instead of passing silently", () => {
  // The manifest lags the tree: upstream editing a file the fork changed but
  // never registered used to count as "no overlap" and push straight to main.
  const path = "lib/unregistered-fixture.ts";
  assert.equal(manifest.driftedUpstreamFiles[path], undefined, "fixture must stay unregistered");

  const result = classifyIncomingChanges([path, "lib/shell-words.ts"], manifest, [path, "lib/patch.ts"]);
  assert.equal(result.reviewRequired, true);
  assert.equal(result.highestRisk, UNREGISTERED_RISK);
  assert.equal(result.overlaps.length, 1);
  assert.equal(result.overlaps[0].path, path);
  assert.equal(result.overlaps[0].risk, "medium");
  assert.match(result.overlaps[0].reason, /fork-modified upstream file not registered in fork-ownership\.json/);
  assert.match(formatReport(result), /risk: medium, fork drift: unmeasured/);
});

test("registered files keep their own risk whether or not the fork-touched list names them", () => {
  const touched = classifyIncomingChanges(["components/SessionSidebar.tsx"], manifest, ["components/SessionSidebar.tsx"]);
  const untouched = classifyIncomingChanges(["components/SessionSidebar.tsx"], manifest, []);
  for (const result of [touched, untouched]) {
    assert.equal(result.overlaps.length, 1);
    assert.equal(result.overlaps[0].risk, manifest.driftedUpstreamFiles["components/SessionSidebar.tsx"].risk);
    assert.notEqual(result.overlaps[0].registered, false);
  }
});

test("without a fork-touched list every changed file is assumed fork-modified", () => {
  // Fail closed: a caller that forgets the list gets a review, not a push.
  const result = classifyIncomingChanges(["lib/shell-words.ts", "package-lock.json"], manifest);
  assert.equal(result.reviewRequired, true);
  assert.deepEqual(result.overlaps.map((entry) => entry.path), ["lib/shell-words.ts"]);
});

test("the sync workflow hands the fork-touched list to the classifier", async () => {
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(join(rootDir, ".github/workflows/component-updates.yml"), "utf8");
  assert.match(workflow, /git diff --name-only "\$base" HEAD > "\$fork_touched"/);
  assert.match(workflow, /fork-ownership\.mjs classify - --fork-touched "\$fork_touched"/);
});

test("unregistered fork-touched tests, docs and images do not hold the sync", async () => {
  const manifest = await readForkOwnership();
  const changed = ["lib/shell-words.test.mjs", "docs/agents/tools.md", "e2e/run.mjs", "public/icons/icon.png", "lib/unregistered-fixture.ts"];
  const result = classifyIncomingChanges(changed, manifest, changed);
  const risk = Object.fromEntries(result.overlaps.map((entry) => [entry.path, entry.risk]));
  for (const path of changed.slice(0, 4)) assert.equal(risk[path], "low", path);
  assert.equal(risk["lib/unregistered-fixture.ts"], "medium");
  assert.equal(result.reviewRequired, true, "the code file still needs review");
  const onlyNonCode = classifyIncomingChanges(changed.slice(0, 4), manifest, changed);
  assert.equal(onlyNonCode.reviewRequired, false);
});
