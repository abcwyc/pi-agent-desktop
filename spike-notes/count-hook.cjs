// Counts module files loaded (CJS + ESM) and writes them on exit.
const { registerHooks } = require("node:module");
const fs = require("node:fs");
const seen = new Set();
registerHooks({ load(url, context, next) { if (url.startsWith("file:")) seen.add(url); return next(url, context); } });
const out = process.env.PI_BENCH_MODULES_OUT;
const dump = () => { if (out) fs.writeFileSync(`${out}.${process.pid}`, [...seen].join("\n")); };
process.on("SIGTERM", () => { dump(); process.exit(0); });
process.on("exit", dump);
