import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

// Session → HTML export, run through the pi CLI's own `--export`.

const execFileAsync = promisify(execFile);

/**
 * CLI entries under the SDK package, in order of preference. The desktop
 * payload keeps only the bundle: scripts/sdk-bundle.mjs prunes `dist/cli.js`
 * and most of what `dist/core/export-html/index.js` imports, so neither can be
 * relied on there.
 */
const CLI_ENTRIES = [["dist", "bundle", "cli.js"], ["dist", "cli.js"]];

/** The pi CLI script in the first of `packageDirs` that has one. */
export function findPiCli(packageDirs: readonly string[]): string | null {
  for (const packageDir of packageDirs) {
    for (const entry of CLI_ENTRIES) {
      const candidate = join(packageDir, ...entry);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

async function getSdkPackageDirs(): Promise<string[]> {
  const dirs = [join(process.cwd(), "node_modules", "@earendil-works", "pi-coding-agent")];
  try {
    const { getPackageDir } = await import("@earendil-works/pi-coding-agent");
    dirs.unshift(getPackageDir());
  } catch {
    // The working directory's copy is still worth trying.
  }
  return dirs;
}

/** Writes the session file at `filePath` to `outputPath` as a standalone HTML page. */
export async function exportSessionHtml(
  filePath: string,
  outputPath: string,
  packageDirs?: readonly string[],
): Promise<void> {
  const cliPath = findPiCli(packageDirs ?? (await getSdkPackageDirs()));
  if (!cliPath) throw new Error("pi CLI not found");

  await execFileAsync(process.execPath, [cliPath, "--export", filePath, outputPath], {
    cwd: process.cwd(),
    timeout: 30_000,
    env: {
      ...process.env,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
    },
    maxBuffer: 1024 * 1024,
  });
}
