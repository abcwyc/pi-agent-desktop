import { stripAnsi } from "@/lib/ansi";
import type { ToolCallContent, ToolResultMessage } from "@/lib/types";

export type TestCounts = { total: number; passed: number; failed: number; skipped: number; cancelled: number };
type Runner = "Node" | "Jest" | "Vitest" | "pytest" | "Go" | "Rust";
type CheckKind = "test" | "types" | "lint" | "build";
export interface QualityCheck {
  id: string;
  kind: CheckKind;
  runner?: Runner;
  counts?: TestCounts;
  status: "failed" | "completed" | "unparsed" | "unknown";
}

// Recognize a single, direct invocation. Never evaluate shell syntax, show
// arguments, or attribute the exit status of a pipeline to one of its parts.
function invocation(command: string): { kind: CheckKind; runner?: Runner } | undefined {
  const line = command.trim();
  if (!/^[\w./*:@=+,-]+(?:[ \t]+[\w./*:@=+,-]+)*$/.test(line)) return;
  const args = line.split(/[ \t]+/);
  if (args.some(arg => /^(?:--help|-h|--version|--listTests|--collect-only|--showConfig|--list|--no-run)$/.test(arg))) return;
  if (/^(?:npm|pnpm|yarn|bun)$/.test(args[0])) {
    const script = args[1] === "run" ? args[2] : args[1];
    if (/^test(?::[\w-]+)?$/.test(script)) return { kind: "test" };
    if (script === "build" && (args[1] === "run" || args[0] !== "npm")) return { kind: "build" };
    if (script === "typecheck" || script === "type-check") return { kind: "types" };
    if (script === "lint") return { kind: "lint" };
  }
  if (args[0] === "npx" || args[0] === "pnpm" || args[0] === "yarn") args.shift();
  if (args[0] === "exec") args.shift();
  const tool = args[0]?.replace(/^(?:\.\/)?node_modules\/\.bin\//, "");
  if (tool === "tsc") return { kind: "types" };
  if (tool === "eslint") return { kind: "lint" };
  if ((tool === "vite" || tool === "next" || tool === "cargo" || tool === "go") && args[1] === "build") return { kind: "build" };
  if (tool === "node" && args[1] === "--test") return { kind: "test", runner: "Node" };
  if (tool === "vitest" || tool === "jest") return { kind: "test", runner: tool === "vitest" ? "Vitest" : "Jest" };
  if (tool === "pytest" || (/^python3?$/.test(tool) && args[1] === "-m" && args[2] === "pytest")) return { kind: "test", runner: "pytest" };
  if (tool === "go" && args[1] === "test") return { kind: "test", runner: "Go" };
  if (tool === "cargo" && args[1] === "test") return { kind: "test", runner: "Rust" };
}

function counts(passed: number, failed = 0, skipped = 0, cancelled = 0, total = passed + failed + skipped + cancelled): TestCounts | undefined {
  if (!Number.isSafeInteger(total) || total !== passed + failed + skipped + cancelled) return;
  return { passed, failed, skipped, cancelled, total };
}

// Count only top-level test events, never the package pass or nested subtests.
// An incomplete stream cannot establish a total.
function goTests(text: string): TestCounts | undefined {
  const running = new Set<string>();
  const packages = new Set<string>();
  const seen = new Set<string>();
  let passed = 0, failed = 0, skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const { Action, Package, Test } = JSON.parse(line);
      if (typeof Package !== "string" || typeof Action !== "string") return;
      if (Action === "start") {
        if (packages.has(Package)) return;
        packages.add(Package);
      }
      if (!packages.has(Package)) return;
      if (Test != null && typeof Test !== "string") return;
      if (Test?.includes("/")) continue;
      const key = JSON.stringify([Package, Test]);
      if (Action === "run" && Test) {
        if (running.has(key)) return;
        running.add(key);
      }
      if (!["pass", "fail", "skip"].includes(Action)) continue;
      if (!Test) {
        if (!packages.delete(Package)) return;
        continue;
      }
      if (!running.delete(key) || seen.has(key)) return;
      seen.add(key);
      if (Action === "pass") passed++;
      else if (Action === "fail") failed++;
      else skipped++;
    } catch { return; }
  }
  if (seen.size && !running.size && !packages.size) return counts(passed, failed, skipped);
}

// Reject duplicate categories or extra words rather than silently counting
// only the parts we understand. Jest and Vitest also supply a total to verify.
function categories(text: string, separator: string, total?: number): TestCounts | undefined {
  const values = new Map<string, number>();
  for (const part of text.split(separator)) {
    const match = part.trim().match(/^(\d+) (passed|failed|skipped|todo|xfailed|xpassed|errors?|warnings?|deselected)$/);
    if (!match || values.has(match[2])) return;
    values.set(match[2], Number(match[1]));
  }
  const n = (key: string) => values.get(key) ?? 0;
  if (!["passed", "failed", "skipped", "todo", "xfailed", "xpassed", "error", "errors"].some(key => values.has(key))) return;
  return counts(n("passed"), n("failed") + n("error") + n("errors"), n("skipped") + n("todo") + n("xfailed") + n("xpassed"), 0, total);
}

function parseTests(text: string, runner?: Runner): Pick<QualityCheck, "runner" | "counts"> {
  if (!runner || runner === "Node") {
    const node = text.match(/(?:^|\n)(#|ℹ) tests (\d+)\n\1 suites \d+\n\1 pass (\d+)\n\1 fail (\d+)\n\1 cancelled (\d+)\n\1 skipped (\d+)\n\1 todo (\d+)\n\1 duration_ms \d+(?:\.\d+)?$/);
    if (node) return { runner: "Node", counts: counts(+node[3], +node[4], +node[6] + +node[7], +node[5], +node[2]) };
  }
  if (!runner || runner === "Jest") {
    const jest = text.match(/(?:^|\n)Tests:\s*([^\n]+),\s*(\d+) total\nSnapshots:[^\n]*\nTime:[^\n]*(?:\nRan all test suites[^\n]*)?$/);
    if (jest) return { runner: "Jest", counts: categories(jest[1], ",", +jest[2]) };
  }
  if (!runner || runner === "Vitest") {
    const vitest = text.match(/(?:^|\n) *Tests +([^\n]+) \((\d+)\)\n(?: *Snapshots +[^\n]*\n)? *Start at +[^\n]*\n *Duration +[^\n]*$/);
    if (vitest) return { runner: "Vitest", counts: categories(vitest[1], "|", +vitest[2]) };
  }
  if (runner === "pytest") {
    const pytest = text.split("\n").at(-1)?.match(/^(?:=+ )?([\w ,]+) in \d+(?:\.\d+)?s(?: =+)?$/);
    if (pytest) return { counts: categories(pytest[1], ",") };
  }
  if (runner === "Go") return { counts: goTests(text) };
  if (runner === "Rust") {
    // Cargo emits one summary per binary (including doc tests). Do not use
    // the last binary's count as the whole suite's total.
    const suites = [...text.matchAll(/^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored; \d+ measured; \d+ filtered out; finished in [\d.]+s$/gm)];
    const started = [...text.matchAll(/^running (\d+) tests?$/gm)];
    if (started.length && (started.length !== suites.length || started.some((m, i) => {
      const suite = suites[i];
      return m.index > suite.index || +m[1] !== +suite[2] + +suite[3] + +suite[4];
    }))) return {};
    if (suites.length && suites.length === text.split(/^test result:/m).length - 1 && suites.every(m => (m[1] === "ok") === (+m[3] === 0))) {
      const sum = (index: number) => suites.reduce((acc, m) => acc + Number(m[index]), 0);
      return { counts: counts(sum(2), sum(3), sum(4)) };
    }
  }
  return {};
}

/** No shell, file or network access. The UI only receives counts and fixed labels. */
export function qualityCheck(block: ToolCallContent, result?: ToolResultMessage): QualityCheck | undefined {
  const command = block.input?.command;
  if (block.toolName !== "bash" || typeof command !== "string" || !result || (result.toolName && result.toolName !== "bash")) return;
  const check = invocation(command);
  if (!check) return;
  const raw = result.content?.filter(part => part.type === "text").map(part => part.text).join("\n") ?? "";
  const output = stripAnsi(raw.slice(-16384)).replace(/\r/g, "").trimEnd();
  const exit = output.match(/(?:^|\n)Command exited with code (\d+)$/);
  const text = exit ? output.slice(0, exit.index).trimEnd() : output;
  const needsFullOutput = check.runner === "Rust" || check.runner === "Go";
  const parsed = check.kind === "test" && !(needsFullOutput && raw.length > 16384) ? parseTests(text, check.runner) : {};
  const failed = result.isError || (exit && Number(exit[1]) !== 0) || parsed.counts?.failed || parsed.counts?.cancelled;
  const status = failed ? "failed" : check.kind === "test" && !parsed.counts ? "unparsed"
    : result.isError === false || parsed.counts ? "completed" : "unknown";
  return { id: block.toolCallId, ...check, ...parsed, status };
}
