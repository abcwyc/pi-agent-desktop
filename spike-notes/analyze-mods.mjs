import { readFileSync } from "node:fs";
const lines = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean);
const by = new Map();
for (const l of lines) { const m = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(l); const k = m ? m[1] : (l.includes(".next-desktop") ? "(.next-desktop app code)" : "(other)"); by.set(k, (by.get(k) || 0) + 1); }
console.log("total", lines.length); for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(v).padStart(5), k);
