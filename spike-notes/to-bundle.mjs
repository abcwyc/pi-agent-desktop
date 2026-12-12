// Point the staged SDK at pi's own bundle and drop its unbundled dist.
import { readFileSync, writeFileSync, rmSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const pkgDir = join(process.argv[2], "node_modules/@earendil-works/pi-coding-agent");
const pkgPath = join(pkgDir, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.exports["."] = { types: "./dist/index.d.ts", import: "./dist/bundle/index.js" };
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
const keep = ["bundle", "modes/interactive/theme", "modes/interactive/assets", "core/export-html", "extensions/llama"].map((p) => join(pkgDir, "dist", p));
let removed = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (keep.some((k) => p === k)) continue;
    if (keep.some((k) => k.startsWith(p + "/"))) { walk(p); continue; }
    const n = statSync(p).isDirectory() ? countFiles(p) : 1;
    rmSync(p, { recursive: true, force: true }); removed += n;
  }
};
const countFiles = (d) => readdirSync(d).reduce((s, n) => s + (statSync(join(d, n)).isDirectory() ? countFiles(join(d, n)) : 1), 0);
walk(join(pkgDir, "dist"));
console.log("removed", removed, "files from", relative(process.cwd(), pkgDir));
