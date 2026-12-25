import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ChatDocumentFailure, ChatDocumentKind, ChatDocumentTextFile } from "./chat-documents";

/**
 * Runs bin/document-text.mjs on one untrusted document. The child is a separate process with
 * a deadline and a heap limit, gets no environment of ours, and Node's permission model lets
 * it read only the parser packages and its input and write only its output directory.
 */

const TIMEOUT_MS = 30_000;
const MAX_HEAP_MB = 512;
const MAX_PARALLEL = 2;

export type DocumentTextResult =
  | {
    ok: true;
    kind: ChatDocumentKind;
    files: ChatDocumentTextFile[];
    pages?: number;
    emptyPages?: number;
    sheets?: number;
    missingFormulas?: number;
    truncated?: boolean;
  }
  | { ok: false; reason: ChatDocumentFailure };

// Shared across route bundles and hot reloads, like the other process-wide state.
const shared = globalThis as typeof globalThis & { __piDocumentSlots?: { active: number; waiting: (() => void)[] } };

async function withSlot<T>(run: () => Promise<T>): Promise<T> {
  const slots = shared.__piDocumentSlots ??= { active: 0, waiting: [] };
  if (slots.active >= MAX_PARALLEL) await new Promise<void>((resolve) => slots.waiting.push(resolve));
  else slots.active += 1;
  try {
    return await run();
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.active -= 1;
  }
}

/** The app's own directory and every `node_modules` above it: npm may hoist the parsers there. */
function readableRoots(packageRoot: string): string[] {
  const roots = [packageRoot];
  for (let directory = dirname(packageRoot); ; directory = dirname(directory)) {
    const modules = join(directory, "node_modules");
    if (existsSync(modules)) roots.push(realpathSync(modules));
    if (dirname(directory) === directory) return roots;
  }
}

export function extractDocumentText(
  input: string,
  outputDir: string,
  displayName: string,
  kind: ChatDocumentKind,
  options: { packageRoot?: string; timeoutMs?: number } = {},
): Promise<DocumentTextResult> {
  // Every way the app starts (next dev, bin/pi-web.js, the desktop server) runs from its own directory.
  const packageRoot = realpathSync(options.packageRoot ?? process.cwd());
  const realInput = realpathSync(input);
  const realOutput = realpathSync(outputDir);
  const args = [
    "--permission",
    ...[...readableRoots(packageRoot).map((root) => join(root, "*")), realInput, join(realOutput, "*")]
      .map((path) => `--allow-fs-read=${path}`),
    `--allow-fs-write=${join(realOutput, "*")}`,
    `--max-old-space-size=${MAX_HEAP_MB}`,
    join(packageRoot, "bin", "document-text.mjs"),
    realInput,
    realOutput,
    displayName,
    kind,
  ];
  return withSlot(() => new Promise((resolve) => {
    execFile(process.execPath, args, {
      cwd: packageRoot,
      // Windows cannot start a process without SystemRoot; nothing else is needed.
      env: { NODE_ENV: "production", ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
      timeout: options.timeoutMs ?? TIMEOUT_MS,
      killSignal: "SIGKILL",
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (stderr) console.error("[pi-web] document text:", stderr.slice(0, 2000));
      if (error?.killed) return resolve({ ok: false, reason: "timeout" });
      try {
        resolve(JSON.parse(stdout) as DocumentTextResult);
      } catch {
        // The child died without an answer: out of memory is the usual cause.
        resolve({ ok: false, reason: error ? "too-large" : "damaged" });
      }
    });
  }));
}
