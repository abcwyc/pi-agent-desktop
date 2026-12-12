import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The modules a file pulls in before its first line runs: every static import,
 * followed through the repo and node_modules, but not `import()` targets, which
 * load later and on their own.
 */
async function staticModules(entry) {
  const result = await build({
    entryPoints: [join(root, entry)],
    absWorkingDir: root,
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
    alias: { "@": root },
    plugins: [{
      name: "static-imports-only",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, (args) =>
          args.kind === "dynamic-import" ? { path: args.path, external: true } : undefined);
      },
    }],
  });
  return Object.keys(result.metafile.inputs);
}

// #299: Next awaits instrumentation's register() before it answers the first
// request, and the desktop shell builds its window only after that request (the
// identity probe) is answered. Importing the pi SDK there opened about a
// thousand files first, tens of seconds on Windows with a virus scanner. Work
// that needs the SDK goes behind an `import()` in instrumentation-node.ts.
for (const entry of ["instrumentation-node.ts", "app/api/desktop/identity/route.ts"]) {
  test(`${entry} loads no pi package before the first request is answered`, async () => {
    const piModules = (await staticModules(entry)).filter((file) => file.includes("@earendil-works/"));
    assert.deepEqual(
      piModules.slice(0, 5),
      [],
      `${piModules.length} pi modules are statically imported; resolve the agent dir with lib/agent-dir.ts or move the import behind import()`,
    );
  });
}
