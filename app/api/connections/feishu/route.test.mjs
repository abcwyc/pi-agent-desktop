import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createJiti } from "jiti";

test("Feishu isolates project sessions, transfers /new and cancels sign-in", async t => {
  const home = mkdtempSync(join(tmpdir(), "pi-feishu-"));
  const agent = join(home, ".pi", "agent");
  const env = { PI_CODING_AGENT_DIR: agent, PI_AGENT_HOME: home, HOME: home, USERPROFILE: home };
  const previous = { ...process.env };
  Object.assign(process.env, env);
  t.after(async () => {
    for (const session of globalThis.__piSessions?.values() ?? []) await session.shutdown();
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(home, { recursive: true, force: true });
  });
  assert.equal(homedir(), home);
  const pkg = join(agent, "npm", "node_modules", "@kismet2496", "pi-feishu-bridge");
  const lib = join(pkg, "lib", "feishu");
  const sdk = join(pkg, "node_modules", "@larksuiteoapi", "node-sdk");
  mkdirSync(lib, { recursive: true });
  mkdirSync(sdk, { recursive: true });
  const name = "@kismet2496/pi-feishu-bridge";
  writeFileSync(join(agent, "settings.json"), JSON.stringify({ packages: ["npm:" + name] }));
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name, type: "module", version: "1.1.1", pi: { extensions: ["./index.ts"] } }));
  writeFileSync(join(pkg, "index.ts"), "export default function () {}");
  writeFileSync(join(sdk, "index.js"), `
    exports.registerApp = ({signal,onQRCodeReady}) => new Promise((resolve,reject) => {
      onQRCodeReady({url:"https://example.org/scan"});
      globalThis.confirmFeishuTest = () => resolve({client_id:"cli_scan",client_secret:"test-secret"});
      signal.addEventListener("abort",()=>reject(new Error("Cancelled")));
    });`);
  const stub = (file, source) => writeFileSync(join(lib, file + ".js"), source);
  stub("config", "export function loadConfig() { return globalThis.feishuCliConfigured; }");
  stub("card-actions", "export function createCardActionHandler() {}");
  stub("gateway-lock", `export async function acquireGatewayLock() {
    return {status:"acquired",handle:{update(){},startHeartbeat(){},setOnLost(){},release(){}}};
  }`);
  stub("messages", `
    export const conversationKey = msg => "p2p:" + msg.senderOpenId;
    export const parseMessageInput = msg => JSON.parse(msg.content);
    export const parseBotCommand = text => text.startsWith("/") ? {name:text.slice(1)} : undefined;`);
  stub("transport", `export class FeishuTransport {
    constructor(config, onMessage) { this.config = config; this.onMessage = onMessage; }
    async start(){
      if (this.config.appId === "cli_invalid") throw new Error(this.config.appSecret);
      this.wsClient = {close(){this.closed = true}};
    }
    async stop(){}
    getBotOpenId(){return "bot"}
  }`);
  stub("message-handler", `export class FeishuMessageHandler {
    constructor(sessions, current){ this.sessions = sessions; this.current = current; }
    async handle(msg) {
      const key = "p2p:" + msg.senderOpenId;
      if(JSON.parse(msg.content).text === "/new") await this.sessions.newConversation(key, text => this.current().replyText(msg.messageId,text));
      else await this.sessions.promptWithImages(key, JSON.parse(msg.content).text, [],
        text => this.current().updateCard("card", text), {runId:"run"});
    }
  }`);

  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  const { GET, POST } = await jiti.import("./route.ts");
  const { allowFileRoot } = await jiti.import("../../../../lib/file-access.ts");
  const projectRoot = join(home, "project");
  mkdirSync(projectRoot);
  allowFileRoot(projectRoot);
  const url = "http://localhost/api/connections/feishu";
  const headers = { host: "localhost", "content-type": "application/json" };
  const send = body => POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
  const status = async () => {
    const result = await (await GET(new Request(url, { headers }))).json();
    assert.ok(!JSON.stringify(result).includes("test-secret"));
    return result;
  };
  const wait = async phase => {
    for (let i = 0; i < 200; i++) {
      const result = await status();
      if (result.phase === phase) return result;
      assert.notEqual(result.phase, "failed");
      await delay(50);
    }
    assert.fail("Timed out waiting for " + phase);
  };
  const disconnect = () => send({action:"disconnect"});
  t.after(disconnect);
  const connect = { action:"connect", method:"qr", projectRoot };
  assert.equal((await GET(new Request(url, { headers:{host:"outside.example"} }))).status, 403);
  assert.equal((await POST(new Request(url, { method:"POST", headers:{...headers, origin:"https://outside.example"},
    body:JSON.stringify(connect) }))).status, 403);
  assert.equal((await send({...connect, projectRoot:undefined})).status, 400);
  assert.equal((await send({...connect, projectRoot:home})).status, 403);
  assert.equal((await send({...connect, sessionId:"old"})).status, 400);
  assert.equal((await send(connect)).status, 202);
  assert.equal((await wait("scan")).qr, "https://example.org/scan");
  assert.equal((await send(connect)).status, 409);
  await disconnect();
  assert.equal((await status()).qr, undefined);

  const manual = {...connect, method:"manual", appId:"cli_example", appSecret:"test-secret", domain:"feishu"};
  globalThis.feishuCliConfigured = true;
  try {
    assert.equal((await send(manual)).status, 202);
    assert.deepEqual((await wait("occupied")).sessions, []);
  } finally {
    delete globalThis.feishuCliConfigured;
  }
  assert.equal((await send({...manual, appId:"cli_invalid"})).status, 202);
  assert.deepEqual((await wait("failed")).sessions, []);
  assert.equal((await send(manual)).status, 202);
  const initial = await wait("connected");
  assert.equal(initial.project, projectRoot);
  assert.equal(initial.sessions.length, 1);
  assert.match(initial.sessions[0].name, /^【飞书】/);
  const { transport, sessions } = globalThis.__piFeishuBridge;
  const replies = [];
  transport.replyText = async (_, text) => replies.push(text);
  await sessions.getSelectedModel("p2p:a");
  await sessions.getSelectedModel("p2p:b");
  const [first, other] = (await status()).sessions;
  assert.equal(first.id, initial.sessions[0].id);
  const receive = text => transport.onMessage({messageId:"om_" + replies.length, chatType:"p2p",
    senderOpenId:"a", chatId:"oc_1", msgType:"text", content:JSON.stringify({text})});
  await receive("/new");
  assert.match(replies[0], /飞书/);
  const [second, same] = (await status()).sessions;
  assert.notEqual(first.id, second.id);
  assert.equal(same.id, other.id);
  const lookup = item => globalThis.__piSessions.get(item.id);
  assert.equal(lookup(first).feishuNewSession, undefined);
  await lookup(second).inner.prompt("/new", {source:"rpc"});
  const [third] = (await status()).sessions;
  assert.notEqual(third.id, second.id);
  assert.equal(lookup(third).inner.sessionManager.getCwd(), projectRoot);
  assert.equal(lookup(second).feishuNewSession, undefined);
  assert.equal(transport.config.appSecret, "test-secret");
  assert.equal(globalThis.__piFeishuBridge.transport, transport);
  await receive("/workspace");
  assert.match(replies.at(-1), /\/new/);
  // Exercise the desktop prompt adapter without sending anything to a model.
  const inner = lookup(third).inner;
  const { prompt, subscribe } = inner;
  let listener, input, output;
  inner.subscribe = fn => { listener = fn; return () => { listener = undefined; }; };
  inner.prompt = async (text, options) => {
    input = {text, options};
    listener({type:"message_end", message:{role:"assistant",content:[{type:"text",text:"test-answer"}]}});
  };
  transport.replyCard = async () => "card";
  transport.updateCard = async (_, card) => { output = JSON.stringify(card); };
  try {
    await receive("test-message");
    assert.match(input.text, /test-message/);
    assert.equal(input.options.expandPromptTemplates, false);
    assert.match(output, /test-answer/);
    assert.equal(listener, undefined);
  } finally {
    Object.assign(inner, {prompt, subscribe});
  }
  const socket = transport.wsClient;
  socket.close = () => { socket.closed = true; };
  const { stopFeishu } = await jiti.import("../../../../lib/feishu-bridge.ts");
  const { restoreConnections } = await jiti.import("../../../../lib/connection-restore.ts");
  await stopFeishu();
  assert.ok(socket.closed);
  assert.equal(lookup(third).feishuNewSession, undefined);
  await lookup(third).shutdown();
  await lookup(other).shutdown();
  assert.equal((await status()).saved, true);
  await Promise.all([restoreConnections(), restoreConnections()]);
  const resumed = await wait("connected");
  assert.deepEqual(resumed.sessions, [third, other]);
  assert.equal(globalThis.__piFeishuBridge.transport.config.appSecret, "test-secret");
  await lookup(third).inner.prompt("/new", {source:"rpc"});
  assert.notEqual((await status()).sessions[0].id, third.id);
  await disconnect();
  await restoreConnections();
  assert.equal(globalThis.__piFeishuBridge, undefined);
  assert.equal((await status()).phase, "offline");

  assert.equal((await send(connect)).status, 202);
  await wait("scan");
  globalThis.confirmFeishuTest();
  delete globalThis.confirmFeishuTest;
  const scanned = await wait("connected");
  await stopFeishu();
  await lookup(scanned.sessions[0]).shutdown();
  globalThis.feishuCliConfigured = true;
  try {
    await restoreConnections();
    assert.equal((await wait("occupied")).saved, true);
  } finally {
    delete globalThis.feishuCliConfigured;
  }
  await restoreConnections();
  assert.deepEqual((await wait("connected")).sessions, scanned.sessions);
  assert.equal(globalThis.__piFeishuBridge.transport.config.appId, "cli_scan");
  await stopFeishu();
  await disconnect();
  await restoreConnections();
  assert.equal((await status()).phase, "offline");
});
