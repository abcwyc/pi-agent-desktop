import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultAgentDir } from "./agent-dir";
import { getGlobalSettingsPath, readGlobalSettings } from "./global-settings-file";
import { serializeByKey } from "./key-serializer";
import { FEISHU_SOURCE, type FeishuStatus } from "./feishu-connection";
import { FeishuSessions } from "./feishu-sessions";
import { connectionProject } from "./connection-project";
import { forgetConnection, saveConnection, savedConnection, type FeishuCredentials } from "./connection-store";

type Message = { messageId: string; senderOpenId: string; chatId: string };
interface Transport {
  start(): Promise<void>;
  stop(): Promise<void>;
  getBotOpenId(): string;
  replyText(id: string, text: string): Promise<void>;
  wsClient?: { getConnectionStatus?(): { state: string }; close?(): void };
}
interface Lock {
  update(status: string): Promise<void>;
  startHeartbeat(): void;
  setOnLost(fn: () => Promise<void>): void;
  release(): Promise<void>;
}
type Bridge = {
  sessions: FeishuSessions;
  phase: FeishuStatus["phase"];
  controller: AbortController;
  qr?: string;
  transport?: Transport;
  lock?: Lock;
};
declare global {
  var __piFeishuBridge: Bridge | undefined;
}
const turns = Symbol.for("pi-web.feishu.turns");
const management = Symbol.for("pi-web.feishu.management");

async function installation(): Promise<Pick<FeishuStatus, "plugin" | "version"> & { root?: string }> {
  const agent = defaultAgentDir();
  const entry = await readGlobalSettings(getGlobalSettingsPath(agent), settings =>
    Array.isArray(settings.packages) && settings.packages.find(item => {
      const source = typeof item === "string" ? item : item?.source;
      return source === FEISHU_SOURCE || (typeof source === "string" && source.startsWith(FEISHU_SOURCE + "@"));
    }));
  const root = join(agent, "npm", "node_modules", "@kismet2496", "pi-feishu-bridge");
  const manifest = join(root, "package.json");
  if (!entry || !existsSync(manifest)) return { plugin: "missing" };
  const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
  if (name !== FEISHU_SOURCE.slice(4)) return { plugin: "missing" };
  if (Array.isArray(entry.extensions) && !entry.extensions.some((path: string) => path.endsWith("feishu/index.ts"))) {
    return { plugin: "disabled", version };
  }
  return { plugin: "installed", root, version };
}

export async function feishuStatus(): Promise<FeishuStatus> {
  const { plugin, version } = await installation();
  const bridge = globalThis.__piFeishuBridge;
  const saved = savedConnection("feishu");
  const phase = bridge?.phase ?? (saved ? "warning" : "offline");
  const state = bridge?.transport?.wsClient?.getConnectionStatus?.().state;
  return {
    plugin, version, project: bridge?.sessions.cwd ?? saved?.cwd, sessions: bridge?.sessions.list() ?? [],
    saved: !!saved,
    phase: phase !== "connected" || !state || state === "connected" ? phase
      : state === "connecting" ? "connecting" : "warning",
    qr: phase === "scan" ? bridge?.qr : undefined,
  };
}

async function release(bridge: Bridge) {
  bridge.controller.abort();
  bridge.qr = undefined;
  bridge.sessions.close();
  const transport = bridge.transport;
  bridge.transport = undefined;
  try {
    // 1.1.1 calls WSClient.stop(), but newer Lark SDKs expose close().
    transport?.wsClient?.close?.();
    await transport?.stop();
  } finally {
    await bridge.lock?.release();
    bridge.lock = undefined;
  }
}

// Use the installed extension's shared transport, message parser, CardKit handler
// and gateway lock. Its CLI daemon owns separate sessions and cannot attach to
// the desktop registry. Never import code from a selected project.
async function open(bridge: Bridge, root: string, credentials?: FeishuCredentials, peers?: [string, string][]) {
  const load = (file: string) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(join(root, "lib", "feishu", file + ".js")).href);
  const [transportModule, handlerModule, messages, locks, cards, config] = await Promise.all(
    ["transport", "message-handler", "messages", "gateway-lock", "card-actions", "config"].map(load),
  );
  const signal = bridge.controller.signal;
  signal.throwIfAborted();
  // A separately configured CLI bridge can override routing, group access and
  // card credentials via loadConfig(). Never silently reuse or overwrite it.
  if (config.loadConfig()) {
    bridge.phase = "occupied";
    return;
  }
  if (!credentials) {
    // The extension's registerFeishuApp prints the URL to stdout. Use its
    // installed SDK callback instead so only the local management UI sees it.
    const fromPlugin = process.getBuiltinModule("node:module").createRequire(join(root, "package.json"));
    const sdk = fromPlugin("@larksuiteoapi/node-sdk");
    const result = await sdk.registerApp({
      source: "pi-feishu-extension", signal,
      onQRCodeReady({ url }: { url: string }) {
        if (signal.aborted) return;
        bridge.qr = url;
        bridge.phase = "scan";
      },
    });
    credentials = { appId: result.client_id, appSecret: result.client_secret,
      domain: result.user_info?.tenant_brand === "lark" ? "lark" : "feishu" };
  }
  signal.throwIfAborted();
  bridge.qr = undefined;
  bridge.phase = "connecting";
  const acquired = await locks.acquireGatewayLock(bridge.sessions.cwd, false, credentials.appId);
  if (acquired.status !== "acquired") {
    bridge.phase = "occupied";
    return;
  }
  bridge.lock = acquired.handle as Lock;
  signal.throwIfAborted();
  if (peers) await bridge.sessions.open(peers);
  signal.throwIfAborted();
  const current = () => signal.aborted ? undefined : bridge.transport;
  const handler = new handlerModule.FeishuMessageHandler(bridge.sessions, current);
  const action = cards.createCardActionHandler(bridge.sessions, current);
  const transport: Transport = new transportModule.FeishuTransport({
    ...config.DEFAULT_CONFIG, ...credentials, groupPolicy: "mention", cardActionMode: "ws", autoStart: false,
  }, async (msg: Message) => {
    if (!current() || !msg.chatId || !msg.senderOpenId || msg.senderOpenId === "unknown") return;
    const parsed = messages.parseMessageInput(msg, transport.getBotOpenId(), { parseInteractiveCards: true });
    const cmd = messages.parseBotCommand(parsed.text || "");
    if (cmd?.name === "stop") return handler.handle(msg);
    // No remote workspace changes, configuration writes or history browsing.
    if (cmd && cmd.name !== "new") return transport.replyText(msg.messageId, "Pi Agent · /new 新建对话 · /stop 停止");
    await serializeByKey(turns, messages.conversationKey(msg), async () => {
      if (current()) await handler.handle(msg);
    });
  }, action);
  bridge.transport = transport;
  try {
    await transport.start();
  } finally {
    // Cancellation can race the bot probe, before start creates its socket.
    if (signal.aborted) {
      transport.wsClient?.close?.();
      await transport.stop();
    }
  }
  signal.throwIfAborted();
  if (!peers) await bridge.sessions.open();
  signal.throwIfAborted();
  bridge.lock.setOnLost(async () => {
    await release(bridge);
    bridge.phase = "occupied";
  });
  await bridge.lock.update("connected");
  signal.throwIfAborted();
  bridge.lock.startHeartbeat();
  const login = credentials;
  bridge.sessions.persistWith(peers => saveConnection("feishu", { cwd: bridge.sessions.cwd, credentials: login, peers }));
  bridge.phase = "connected";
}

// No cwd means a background restore. Read the binding inside the same queue as
// explicit disconnect, so a stale retry cannot resurrect a removed account.
export function startFeishu(cwd?: string, credentials?: FeishuCredentials) {
  return serializeByKey(management, "bridge", async () => {
    const previous = globalThis.__piFeishuBridge;
    if (previous && previous.phase !== "failed" && previous.phase !== "occupied") return false;
    const saved = savedConnection("feishu");
    if (cwd !== undefined && saved) return false;
    if (cwd === undefined) {
      if (!saved || !await connectionProject(saved.cwd)) return false;
      cwd = saved.cwd;
      credentials = saved.credentials;
    }
    const { root } = await installation();
    if (!root) return false;
    const bridge: Bridge = { sessions: new FeishuSessions(cwd), phase: "connecting", controller: new AbortController() };
    globalThis.__piFeishuBridge = bridge;
    void open(bridge, root, credentials, saved?.peers).catch(async () => {
      await release(bridge).catch(() => {});
      bridge.phase = "failed";
    });
    return true;
  });
}

export function stopFeishu(disconnect = false) {
  return serializeByKey(management, "bridge", async () => {
    const bridge = globalThis.__piFeishuBridge;
    if (disconnect) forgetConnection("feishu");
    if (!bridge) return;
    await release(bridge);
    globalThis.__piFeishuBridge = undefined;
  });
}
