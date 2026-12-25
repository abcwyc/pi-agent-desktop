import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { linkDirectory } from "../scripts/test-platform.mjs";
import { sampleDocx } from "./__fixtures__/document-samples.mjs";

// A home and an agent directory of our own, set before the modules read them.
const root = realpathSync.native(await mkdtemp(path.join(os.tmpdir(), "pi-chat-folders-")));
const home = path.join(root, "home");
const agentDir = path.join(home, ".pi", "agent");
const invoices = path.join(home, "Documents", "invoices");
await Promise.all([mkdir(invoices, { recursive: true }), mkdir(path.join(agentDir, "extensions"), { recursive: true })]);
Object.assign(process.env, { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agentDir });
delete process.env.PI_WEB_HOSTNAME;
test.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { CHAT_FOLDERS_TYPE, MAX_CHAT_FOLDERS, changeChatFolders, chatFolderStatus, chatFoldersSection, readChatFolders, usableChatFolders } = await jiti.import("./chat-folders.ts");
const { lastTurnHitChatFolderBlock } = await jiti.import("./chat-shell-block.ts");
const { chatFolderToolBlockReason } = await jiti.import("./chat-workspace-policy.ts");
const { getRpcSession, startRpcSession } = await jiti.import("./rpc-manager.ts");
const route = await jiti.import("../app/api/sessions/[id]/chat-folders/route.ts");

const entry = (sessionId, paths, extra = {}) => ({
  type: "custom", customType: CHAT_FOLDERS_TYPE,
  data: { version: 1, sessionId, folders: paths.map((p) => ({ path: p, access: "read" })), ...extra },
});

test("the newest entry decides, and only in the session it names", () => {
  assert.deepEqual(readChatFolders([], "a"), []);
  const log = [entry("a", [invoices]), entry("a", [])];
  assert.deepEqual(readChatFolders(log.slice(0, 1), "a"), [{ path: invoices, access: "read" }]);
  assert.deepEqual(readChatFolders(log, "a"), []);
  // A fork taken before the folder was removed carries only the first entry.
  assert.deepEqual(readChatFolders(log.slice(0, 1), "fork"), []);
  assert.deepEqual(readChatFolders([entry("a", [invoices]), entry("a", [invoices], { version: 2 })], "a"), [], "an unknown newer entry opens nothing");
  assert.deepEqual(readChatFolders([entry("a", ["relative"])], "a"), []);
});

test("places that hold logins, or hold everything, cannot be added", async () => {
  const add = (p) => changeChatFolders([], { action: "add", path: p });
  await Promise.all([".ssh", ".config/app", "Library/Preferences", "AppData/Local", "Library/CloudStorage/Drive/work"]
    .map((dir) => mkdir(path.join(home, dir), { recursive: true })));
  for (const refused of [
    path.parse(root).root, root, home, path.join(home, ".pi"), agentDir, path.join(agentDir, "extensions"),
    path.join(home, ".ssh"), path.join(home, ".config", "app"), path.join(home, "AppData", "Local"),
  ]) assert.deepEqual(add(refused), { ok: false, reason: "refused" }, refused);
  if (process.platform === "darwin") {
    assert.equal(add(path.join(home, "Library", "Preferences")).reason, "refused");
    assert.equal(add(path.join(home, "Library", "CloudStorage")).reason, "refused");
    assert.equal(add(path.join(home, "Library", "CloudStorage", "Drive")).ok, true);
  }
  // Another spelling of the same place, where the disk ignores letter case.
  if (existsSync(path.join(home, ".SSH"))) assert.equal(add(path.join(home, ".SSH")).reason, "refused");
  const link = path.join(root, "innocent");
  await linkDirectory(path.join(home, ".ssh"), link);
  assert.equal(add(link).reason, "refused");
  assert.equal(add(path.join(home, "nowhere")).reason, "not-found");
  assert.equal(add("Documents").reason, "not-found");
  assert.equal(add(invoices).folders[0].path, invoices);
  assert.equal(changeChatFolders(add(invoices).folders, { action: "add", path: invoices }).folders.length, 1);
  const full = Array.from({ length: MAX_CHAT_FOLDERS }, (_, i) => ({ path: `/f${i}`, access: "read" }));
  assert.equal(changeChatFolders(full, { action: "add", path: invoices }).reason, "too-many");
});

test("a folder that moved, or became a link, stops working and stays listed", async () => {
  const folder = path.join(home, "Documents", "moving");
  await mkdir(folder);
  const log = [entry("a", [folder])];
  assert.deepEqual(usableChatFolders(log, "a"), [folder]);
  await rename(folder, `${folder}-2`);
  assert.equal(chatFolderStatus(folder), "missing");
  await linkDirectory(path.join(home, ".ssh"), folder);
  assert.equal(chatFolderStatus(folder), "missing");
  assert.deepEqual(usableChatFolders(log, "a"), []);
  assert.equal(readChatFolders(log, "a").length, 1);
});

test("an added folder opens to the tools that read, and to nothing else", async () => {
  const chat = path.join(agentDir, "chats", "policy");
  const outside = path.join(home, "Documents", "invoices-private");
  await Promise.all([mkdir(chat, { recursive: true }), mkdir(outside)]);
  await Promise.all([
    writeFile(path.join(invoices, "a.txt"), "a"), writeFile(path.join(invoices, ".npmrc"), "token"), writeFile(path.join(outside, "b.txt"), "b"),
  ]);
  await linkDirectory(outside, path.join(invoices, "way-out"));
  const reason = (tool, input) => chatFolderToolBlockReason(tool, input, chat, [], undefined, [invoices]);
  const file = path.join(invoices, "a.txt");
  for (const [tool, input] of [
    ["read", { path: file }], ["read_document", { path: file }], ["ls", { path: invoices }],
    ["grep", { path: invoices, pattern: "x" }], ["find", { path: invoices, pattern: "*.txt" }],
  ]) assert.equal(reason(tool, input), null, tool);
  // Only a refusal that adding a folder would fix brings up the offer to add one.
  const offers = (tool, input) => lastTurnHitChatFolderBlock([{ role: "user" }, { role: "toolResult", content: reason(tool, input) ?? "" }]);
  assert.equal(offers("read", { path: path.join(outside, "b.txt") }), true);
  assert.equal(offers("ls", { path: outside }), true);
  assert.equal(offers("read", { path: path.join(invoices, ".npmrc") }), false);
  assert.equal(offers("write", { path: path.join(outside, "b.txt"), content: "x" }), false);
  assert.match(reason("write", { path: path.join(invoices, "new.txt"), content: "x" }), /reading only/);
  assert.match(reason("edit", { path: file, edits: [] }), /reading only/);
  for (const target of [path.join(outside, "b.txt"), path.join(invoices, "..", "invoices-private", "b.txt"), path.join(invoices, "way-out", "b.txt"), home]) {
    for (const tool of ["read", "read_document", "ls", "grep", "find", "write"]) assert.ok(reason(tool, { path: target, pattern: "x" }), `${tool} ${target}`);
  }
  assert.match(reason("read", { path: path.join(invoices, ".npmrc") }), /never readable/);
  assert.match(reason("grep", { path: path.join(invoices, ".npmrc"), pattern: "x" }), /never readable/);
  assert.ok(reason("find", { path: invoices, pattern: "../**" }));
  assert.equal(chatFolderToolBlockReason("read", { path: file }, chat, []) === null, false, "without the folder it is closed");
});

test("the prompt names the folders as data", () => {
  assert.equal(chatFoldersSection([]), undefined);
  const section = chatFoldersSection(["/x/line\nbreak"]);
  assert.match(section, /"\/x\/line\\nbreak"/);
});

test("a real chat reads a folder it was given, keeps it across a restart, and loses it at once", async () => {
  await writeFile(path.join(agentDir, "extensions", "faux.js"), `
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-ai"))};
const faux = fauxProvider({ provider: "folders-faux", models: [{ id: "m" }] });
const answer = (context) => {
  const last = context.messages.at(-1);
  if (last.role !== "user") return fauxAssistantMessage("done");
  const text = typeof last.content === "string" ? last.content : last.content.map((block) => block.text ?? "").join("");
  const [tool, input] = JSON.parse(Buffer.from(text, "base64").toString());
  return fauxAssistantMessage([fauxToolCall(tool, input)], { stopReason: "toolUse" });
};
faux.setResponses(Array.from({ length: 100 }, () => answer));
export default (pi) => pi.registerProvider(faux.provider);
`);
  await writeFile(path.join(invoices, "march.docx"), await sampleDocx(["Total for March: 412"]));
  await writeFile(path.join(invoices, "april.txt"), "Total for April: 97");
  const started = await startRpcSession("__new__folders", "", path.join(agentDir, "chats"), {
    initialModel: { provider: "folders-faux", modelId: "m" },
  });
  const id = started.realSessionId;
  let session = started.session;
  const call = async (tool, input) => {
    // Encoded, because a path the user writes in a message may be read anyway.
    await session.send({ type: "prompt", message: Buffer.from(JSON.stringify([tool, input])).toString("base64") });
    const until = Date.now() + 20_000;
    while (session.isRunning() && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    const result = session.inner.sessionManager.getEntries().filter((e) => e.message?.role === "toolResult").at(-1).message;
    return { error: result.isError, text: result.content.map((block) => block.text ?? "").join("") };
  };
  const request = (method, body, headers = {}) => new Request(`http://localhost/api/sessions/${id}/chat-folders`, {
    method, headers: { host: "localhost", "content-type": "application/json", ...headers }, body: body && JSON.stringify(body),
  });
  const params = { params: Promise.resolve({ id }) };
  const post = (body, headers) => route.POST(request("POST", body, headers), params);
  const april = path.join(invoices, "april.txt");
  const march = path.join(invoices, "march.docx");

  try {
    assert.equal((await call("read", { path: april })).error, true);
    assert.equal((await post({ action: "add", path: invoices }, { "x-forwarded-for": "100.64.0.2" })).status, 403, "not from another device");
    assert.equal((await post({ action: "add", path: home })).status, 422);
    const added = await post({ action: "add", path: invoices });
    assert.equal(added.status, 200, await added.clone().text());
    assert.deepEqual((await added.json()).folders, [{ path: invoices, access: "read", name: "invoices", status: "ok" }]);

    assert.match((await call("read", { path: april })).text, /April: 97/);
    assert.match((await call("grep", { path: invoices, pattern: "April" })).text, /97/);
    assert.match((await call("ls", { path: invoices })).text, /march\.docx/);
    const document = await call("read_document", { path: march });
    assert.match(document.text, /March: 412/);
    const kept = /Original: (attachments\/[0-9a-f]+\/march\.docx)\]/.exec(document.text)[1];
    assert.deepEqual(await readFile(path.join(session.cwd, kept)), await readFile(march));
    assert.equal((await call("write", { path: path.join(invoices, "new.txt"), content: "x" })).error, true);
    assert.equal(existsSync(path.join(invoices, "new.txt")), false);

    // The choice is in the session file: a restart keeps it, a copy under another id does not.
    const file = session.sessionFile;
    await session.shutdown();
    session = (await startRpcSession(id, file, undefined)).session;
    assert.equal((await call("read", { path: april })).error, false);
    process.env.PI_WEB_HOSTNAME = "0.0.0.0";
    assert.equal((await call("read", { path: april })).error, true, "off while other machines can reach the server");
    delete process.env.PI_WEB_HOSTNAME;

    // Removing counts for the very next call.
    assert.equal((await post({ action: "remove", path: invoices })).status, 200);
    assert.equal((await call("read", { path: april })).error, true);
    assert.equal(session, getRpcSession(id), "nothing restarted");
    assert.deepEqual((await (await route.GET(request("GET"), params)).json()).folders, []);
  } finally {
    delete process.env.PI_WEB_HOSTNAME;
    await session.shutdown();
  }
});
