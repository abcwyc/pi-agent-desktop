import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { GET, POST } = await jiti.import("./route.ts");
const { overview, runKnowledgeAction } = await jiti.import("../../../lib/knowledge.ts");
const signal = new AbortController().signal;
const base = { id: "123", name: "Notes", source_type: "text", source_path: null, status: "ready" };

test("conversation references stay within the selected base and bound excerpts", async () => {
  const hit = { kb_name: base.name, file_path: "manual.md", start_line: 2, end_line: 3, snippet: "x".repeat(1500) };
  const client = {
    list: async () => [base],
    async search(query, options) {
      assert.equal(query, "question");
      assert.deepEqual(options, { limit: 5, kb_id: base.id });
      return { results: [hit, { ...hit, kb_name: "Other" }] };
    },
  };
  const request = { action: "reference", id: base.id, query: "question" };
  const result = await runKnowledgeAction(client, request, signal);
  assert.deepEqual(result.results, [{ path: "manual.md", start: 2, end: 3, excerpt: "x".repeat(1200) }]);
  await assert.rejects(runKnowledgeAction(client, { ...request, id: "deleted" }, signal), /gone/);
});

test("knowledge is local only and requires same-origin JSON before loading any package", async () => {
  const url = "http://localhost/api/knowledge";
  const host = "localhost";
  assert.equal((await GET(new Request(url, { headers: { host, "x-forwarded-for": "192.168.0.2" } }))).status, 403);
  assert.equal((await POST(new Request(url, { method: "POST", headers: { host, origin: "https://example.com" } }))).status, 403);
  assert.equal((await POST(new Request(url, { method: "POST", headers: { host } }))).status, 415);
});

test("missing and disabled global packages do not start a daemon", async (t) => {
  const agent = await mkdtemp(join(tmpdir(), "knowledge-agent-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agent;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(agent, { recursive: true, force: true });
  });
  const request = new Request("http://localhost/api/knowledge", { headers: { host: "localhost" } });
  assert.equal((await (await GET(request)).json()).error, "missing");
  const root = join(agent, "npm/node_modules/pi-knowledge");
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "package.json"), "{}");
  await writeFile(join(agent, "settings.json"), JSON.stringify({
    packages: [{ source: "npm:pi-knowledge@0.16.4", extensions: [] }],
  }));
  assert.equal((await (await GET(request)).json()).error, "disabled");
});

test("only confirmed deletion of an existing ID reaches the daemon", async () => {
  const removed = [];
  const client = { list: async () => [base], remove: async (id) => { removed.push(id); return true; } };
  const remove = { action: "remove", id: base.id };
  await assert.rejects(runKnowledgeAction(client, remove, signal), /invalid/);
  await assert.rejects(runKnowledgeAction(client, { ...remove, id: base.name, confirm: true }, signal), /gone/);
  await assert.rejects(runKnowledgeAction(client, { action: "clear", confirm: true }, signal), /invalid/);
  await runKnowledgeAction(client, { ...remove, confirm: true }, signal);
  assert.deepEqual(removed, [base.id]);
});

test("plans and updates enforce allowed roots, credential exclusions and source-specific capabilities", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "knowledge-files-"));
  const previous = process.env.PI_AGENT_HOME;
  const previousCache = globalThis.__piAllowedRootsCache;
  process.env.PI_AGENT_HOME = home;
  globalThis.__piAllowedRootsCache = { roots: new Set([home]), expiresAt: Infinity };
  t.after(async () => {
    globalThis.__piAllowedRootsCache = previousCache;
    if (previous === undefined) delete process.env.PI_AGENT_HOME;
    else process.env.PI_AGENT_HOME = previous;
    await rm(home, { recursive: true, force: true });
  });
  const sensitive = join(home, ".pi/agent");
  await mkdir(sensitive, { recursive: true });
  const calls = [];
  const client = {
    list: async () => [{ ...base, source_type: "directory", source_path: sensitive }],
    plan: async (...args) => { calls.push(args.at(-1)); return {}; },
  };
  const plan = (source) => runKnowledgeAction(client, { action: "plan", source }, signal);
  await assert.rejects(plan(sensitive), /path/);
  await assert.rejects(plan(home), /path/);
  await assert.rejects(plan(process.cwd()), /path/);
  await assert.rejects(runKnowledgeAction(client, { action: "update", id: base.id }, signal), /path/);
  await plan("This is a note");
  await plan("https://example.com");
  assert.deepEqual(calls, [{ allowedRoots: [], allowNetwork: false }, { allowedRoots: [], allowNetwork: true }]);
});

test("overview and search leave daemon internals and full chunk content on the server", async () => {
  const client = {
    profile: { name: "default" },
    list: async () => [{ ...base, vector_file: "private" }],
    search: async (query, options) => {
      assert.equal(query, "example");
      assert.deepEqual(options, { kb_id: base.id, limit: 10 });
      return { results: [{ snippet: "match", content: "private" }] };
    },
  };
  const data = await overview({ client, version: "0.16.4" }, signal);
  assert.equal(data.bases[0].vector_file, undefined);
  const { results } = await runKnowledgeAction(client, { action: "search", id: base.id, query: "example" }, signal);
  assert.equal(results[0].snippet, "match");
  assert.equal(results[0].content, undefined);
});
