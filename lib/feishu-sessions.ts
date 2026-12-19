import { randomUUID } from "node:crypto";
import { type AgentSessionWrapper, notifyRunningChange, startRpcSession } from "./rpc-manager";
import { invalidateSessionListCache } from "./session-reader";
import { serializeByKey } from "./key-serializer";
import { resumeConnectionSession } from "./connection-project";

type Reply = (text: string) => Promise<void>;
type Image = { type: "image"; data: string; mimeType: string };
type Card = { runId: string; stopImmediately(): Promise<unknown> };
const changes = Symbol.for("pi-web.feishu.sessions");

// Implements the bridge's ConversationRuntime for the desktop's own Pi sessions.
// The first conversation takes the fresh session shown at connect time. Other
// private chats, groups and topics never share its history.
export class FeishuSessions {
  private peers = new Map<string, AgentSessionWrapper>();
  private runs = new Map<string, { session: AgentSessionWrapper; card: Card }>();
  private closed = false;
  private save?: (peers: [string, string][]) => void;
  constructor(readonly cwd: string) {}

  list() {
    return [...this.peers.values()].filter(s => s.isAlive()).map(s => ({
      id: s.sessionId, name: s.inner.sessionManager.getSessionName(),
    }));
  }

  private publish() {
    invalidateSessionListCache();
    notifyRunningChange();
  }

  close() {
    this.closed = true;
    this.save = undefined;
    this.runs.clear();
    for (const session of this.peers.values()) session.feishuNewSession = undefined;
    this.peers.clear();
    this.publish();
  }

  private checkpoint() {
    this.save?.([...this.peers].map(([key, session]) => [key, session.sessionId]));
  }

  persistWith(save: (peers: [string, string][]) => void) {
    this.save = save;
    this.checkpoint();
  }

  private ensure(key: string, replace = false, savedId?: string) {
    return serializeByKey(changes, this.cwd, async () => {
      if (this.closed) throw new Error("Disconnected");
      // A message may have arrived as soon as the socket opened.
      if (!savedId && !key && this.peers.size) return this.peers.values().next().value!;
      let previous = this.peers.get(key);
      if (!previous && key && this.peers.has("")) {
        previous = this.peers.get("");
        this.peers.delete("");
        this.peers.set(key, previous!);
        this.checkpoint();
      }
      if (!replace && previous?.isAlive()) return previous;
      const session = savedId ? await resumeConnectionSession(this.cwd, savedId)
        : (await startRpcSession(`__new__${randomUUID()}`, "", this.cwd)).session;
      await session.waitUntilReady();
      if (this.closed || session.isChat()) throw new Error("Project unavailable");
      if (!savedId) {
        session.inner.setSessionName(`【飞书】${new Date().toLocaleString("sv-SE", { hour12: false })}`);
        session.persistPendingSession();
      }
      if (previous) {
        previous.feishuNewSession = undefined;
        // A desktop /new can arrive while the old reply is still streaming.
        // Keep that turn local once its conversation has moved.
        this.runs.delete(key);
      }
      this.peers.set(key, session);
      this.checkpoint();
      session.feishuNewSession = async () => {
        const entry = [...this.peers].find(([, current]) => current === session);
        if (!entry) throw new Error("Disconnected");
        return (await this.ensure(entry[0], true)).sessionId;
      };
      this.publish();
      return session;
    });
  }

  async open(peers: [string, string][] = []) {
    for (const [key, id] of peers) await this.ensure(key, false, id);
    if (!peers.length) await this.ensure("");
  }

  async newConversation(key: string, reply: Reply) {
    await this.ensure(key, true);
    await reply("已在原项目中开启新的飞书对话。");
  }

  async getSelectedModel(key: string) {
    const model = (await this.ensure(key)).inner.model;
    return model && { ...model, supportsImage: "input" in model && Array.isArray(model.input) && model.input.includes("image") };
  }

  async stopConversation(key: string, reply: Reply, runId?: string) {
    const run = this.runs.get(key);
    if (!run || (runId && run.card.runId !== runId)) {
      await reply("当前没有可停止的任务。");
      return { status: "not_running" };
    }
    this.runs.delete(key);
    await run.session.inner.abort();
    await run.card.stopImmediately();
    return { status: "stopped", body: "已停止" };
  }

  async promptWithImages(key: string, prompt: string, images: Image[], reply: Reply, card: Card, delta?: (text: string) => void) {
    const session = await this.ensure(key);
    if (session.isRunning()) return reply("会话正在运行，请稍后重试。");
    const run = { session, card };
    this.runs.set(key, run);
    let answer = "";
    const unsubscribe = session.inner.subscribe(event => {
      if (this.closed || this.runs.get(key) !== run) return;
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        delta?.(event.assistantMessageEvent.delta);
      }
      if (event.type === "message_end" && event.message.role === "assistant") {
        answer = event.message.content.map(part => part.type === "text" ? part.text : "").join("");
      }
    });
    try {
      // Remote text is model input, never a local extension command.
      const options = { images, expandPromptTemplates: false };
      await session.inner.prompt(prompt, options);
    } catch {
      answer = "Pi 未能完成请求，请在桌面端检查模型与会话状态。";
    } finally {
      unsubscribe();
    }
    if (this.runs.get(key) !== run) return;
    this.runs.delete(key);
    if (!this.closed) await reply(answer);
  }
}
