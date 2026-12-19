"use client";

import { useEffect, useEffectEvent, useState } from "react";
import qrcode from "qrcode-generator";
import { useI18n } from "@/hooks/useI18n";
import { AppSelect } from "./AppSelect";
import { getProjectDisplayNames } from "@/lib/project-display";
import type { SessionInfo } from "@/lib/types";
import type { PluginPackageInfo, PluginsResponse } from "@/lib/api-types";
import { isWechatSource, WECHAT_SOURCE, type WechatConnection } from "@/lib/wechat-connection";
import { FEISHU_SOURCE, type FeishuStatus } from "@/lib/feishu-connection";

const endpoint = "/api/connections/wechat";

function ScanCode({ url }: { url: string }) {
  const code = qrcode(0, "M");
  code.addData(url);
  code.make();
  return <div className="connection-qr" dangerouslySetInnerHTML={{ __html: code.createSvgTag({ scalable: true, margin: 20, cellSize: 4 }) }} />;
}

interface Props {
  projectRoots: string[];
  sessions: SessionInfo[];
  onOpenPlugins?: () => void;
  onSessionsChanged: () => void;
  onOpenSession: (id: string) => void;
}

export function ConnectionsView({ projectRoots, sessions, onOpenPlugins, onOpenSession, onSessionsChanged }: Props) {
  const { t } = useI18n();
  const [selectedRoot, setSelectedRoot] = useState("");
  const projects = getProjectDisplayNames(projectRoots);
  const cwd = projects.has(selectedRoot) ? selectedRoot : "";
  const [active, setActive] = useState<WechatConnection[]>();
  const [lookup, setLookup] = useState<{ cwd: string; plugin: PluginPackageInfo | null }>();
  const plugin = lookup?.cwd === cwd ? lookup?.plugin : undefined;
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<boolean | "credentials">(false);
  const [local, setLocal] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const res = await fetch(endpoint, { signal, cache: "no-store" });
        if (res.status === 403) return setLocal(false);
        if (!res.ok) throw new Error();
        const list: WechatConnection[] = await res.json();
        if (signal.aborted) return;
        setActive(list);
        timer = setTimeout(poll, busy || list.some(c => c.phase !== "connected") ? 1000 : 5000);
      } catch {
        if (!signal.aborted) {
          setActive(undefined);
          setFailed(true);
        }
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [revision, busy]);

  useEffect(() => {
    if (!cwd) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/plugins?cwd=" + encodeURIComponent(cwd), { signal, cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data: PluginsResponse = await res.json();
        const matches = data.packages.filter(p => isWechatSource(p.source));
        if (!signal.aborted) setLookup({ cwd, plugin: matches.find(p => p.status === "loaded") ?? matches[0] ?? null });
      })
      .catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [cwd, revision]);

  const action = plugin?.disabled ? "enable" : !plugin?.installedPath ? "install" : "connect";
  async function perform(action: string, sessionId?: string) {
    setBusy(true);
    setFailed(false);
    const manage = action === "install" || action === "enable";
    try {
      const res = await fetch(manage ? "/api/plugins" : endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manage
          ? { action, cwd, scope: plugin?.scope ?? "global", source: plugin?.source ?? WECHAT_SOURCE }
          : action === "connect" ? { action, projectRoot: cwd } : { action, sessionId }),
      });
      if (!res.ok) {
        if (action === "disconnect" && (await res.json()).error === "credentials_not_removed") {
          setFailed("credentials");
          onSessionsChanged();
          return;
        }
        throw new Error();
      }
      if (manage) setLookup(undefined);
      else onSessionsChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setRevision(n => n + 1);
    }
  }

  function title(item: SessionInfo) {
    return item.name || (item.firstMessage !== "(no messages)" && item.firstMessage?.slice(0, 64)) || item.id.slice(0, 8);
  }

  function target({ sessionId: id, chat }: WechatConnection) {
    const item = sessions.find(s => s.id === id);
    return <button className="connection-target" onClick={() => onOpenSession(id)}>
      {t("connections.session")} · {item ? title(item) : chat ? t("connections.chat") : id}
      {item && <small>{chat ? t("connections.chat") : item.cwd}</small>}
    </button>;
  }

  return <section className="scheduled-view connections-view" aria-label={t("sidebar.connections")}>
    <div className="scheduled-shell">
      <header className="scheduled-header">
        <div>
          <h2 className="scheduled-title">{t("sidebar.connections")}</h2>
          <p className="scheduled-subtitle">{t("connections.intro")}</p>
        </div>
        <div className="scheduled-actions">
          {onOpenPlugins && <button className="scheduled-button" onClick={onOpenPlugins}>{t("knowledge.plugins")}</button>}
          <button className="scheduled-button" disabled={busy} onClick={() => { setFailed(false); setRevision(n => n + 1); }}>{t("knowledge.refresh")}</button>
        </div>
      </header>
      <article className="knowledge-panel">
        <div className="knowledge-line">
          <h3>{t("connections.wechat")}</h3>
          <span className="knowledge-state">{WECHAT_SOURCE}{plugin?.version && " · v" + plugin.version}</span>
        </div>
        {!local ? <p>{t("connections.local")}</p> : <>
          {active?.map(c => <div className="connection-detail" key={c.sessionId}>
            {target(c)}
            <div className="knowledge-line">
              <span role="status" className="knowledge-state" data-state={c.phase === "connected" ? "ready" : c.phase === "warning" ? "error" : ""}>{t(c.saved ? "connections.retrying" : `connections.${c.phase}`)}</span>
              {(c.phase === "connected" || c.phase === "warning") &&
                <button className="scheduled-button scheduled-button--danger" disabled={busy} onClick={() => void perform("disconnect", c.sessionId)}>{t("connections.disconnect")}</button>}
            </div>
            {c.phase === "scan" && <ScanCode url={c.qr} />}
          </div>)}
          {active?.length === 0 && <>
            <div className="connection-detail">
              <span>{t("connections.project")}</span>
              <AppSelect aria-label={t("connections.project")} disabled={busy || !projects.size}
                value={cwd} onValueChange={root => { setSelectedRoot(root); setFailed(false); }}
                options={[
                  { value: "", label: t("connections.choose"), disabled: true },
                  ...Array.from(projects, ([value, label]) => ({ value, label })),
                ]} />
              {cwd && <small className="knowledge-state">{cwd}</small>}
              <small className="knowledge-state">{t(projects.size ? "connections.new" : "connections.empty")}</small>
            </div>
            <div className="knowledge-line">
              <span className="knowledge-state">{t("connections.offline")}</span>
              <button className="scheduled-button scheduled-button--primary" disabled={busy || !cwd || plugin === undefined} onClick={() => void perform(action)}>
                {busy ? "…" : t(plugin === undefined ? "connections.connect" : `connections.${action}`)}
              </button>
            </div>
          </>}
          {!active && !failed && <span role="status">{t("connections.loading")}</span>}
          {failed && <span role="alert" className="knowledge-state" data-state="error">
            {t(failed === "credentials" ? "connections.credentialsFailed" : "connections.failed")}
          </span>}
          <p className="scheduled-subtitle">{t("connections.notice")}</p>
        </>}
      </article>
      <FeishuPanel projects={projects} refresh={revision} onOpenSession={onOpenSession} onSessionsChanged={onSessionsChanged} />
      <article className="knowledge-panel">
        <div className="knowledge-line">
          <h3>{t("connections.ding")}</h3>
          <span className="knowledge-state">{t("connections.future")}</span>
        </div>
      </article>
    </div>
  </section>;
}

const feishuEndpoint = "/api/connections/feishu";

function FeishuPanel({ projects, refresh, onOpenSession, onSessionsChanged }: {
  projects: Map<string, string>;
  refresh: number;
} & Pick<Props, "onOpenSession" | "onSessionsChanged">) {
  const { t } = useI18n();
  const [root, setRoot] = useState("");
  const cwd = projects.has(root) ? root : "";
  const [status, setStatus] = useState<FeishuStatus>();
  const [manual, setManual] = useState(false);
  const [domain, setDomain] = useState("feishu");
  const [error, setError] = useState<"failed" | "local">();
  const [pending, setPending] = useState<"submit" | "refresh">();
  const busy = !!pending;
  const submitting = pending === "submit";
  const updateStatus = useEffectEvent((next: FeishuStatus) => {
    const ids = (s?: FeishuStatus) => s?.sessions.map(item => item.id).join(",") ?? "";
    if (ids(next) !== ids(status)) onSessionsChanged();
    if (pending !== "refresh") setError(undefined);
    setStatus(next);
  });

  useEffect(() => {
    if (submitting) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(feishuEndpoint, { cache: "no-store", signal });
        if (response.status === 403) return setError("local");
        if (!response.ok) throw new Error();
        const next: FeishuStatus = await response.json();
        if (signal.aborted) return;
        updateStatus(next);
        timer = setTimeout(poll, next.phase === "scan" || next.phase === "connecting" ? 1000 : 5000);
      } catch {
        if (!signal.aborted) setError("failed");
      } finally {
        if (!signal.aborted) setPending(undefined);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh, submitting]);

  const pluginAction = status?.plugin === "missing" ? "install" : status?.plugin === "disabled" ? "enable" : null;
  const phase = status?.phase;
  const active = status?.saved || phase === "connected" || phase === "connecting" || phase === "scan" || phase === "warning";

  async function perform(action: string, form?: FormData) {
    setPending("submit");
    setError(undefined);
    const manage = action === "install" || action === "enable";
    try {
      const res = await fetch(manage ? "/api/plugins" : feishuEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manage ? { action, cwd, scope: "global", source: FEISHU_SOURCE }
          : action === "disconnect" ? { action }
          : { action, projectRoot: cwd, method: manual ? "manual" : "qr",
            ...(manual && { domain, appId: String(form?.get("appId")).trim(), appSecret: String(form?.get("appSecret")).trim() }) }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setError("failed");
    } finally {
      setPending("refresh");
    }
  }

  return <article className="knowledge-panel" aria-label={t("connections.feishu")}>
    <div className="knowledge-line">
      <h3>{t("connections.feishu")}</h3>
      <span className="knowledge-state">{FEISHU_SOURCE}{status?.version && " · v" + status.version}</span>
    </div>
    {error && <span role="alert" className="knowledge-state" data-state="error">{t(`connections.${error}`)}</span>}
    {!status && !error && <span role="status">{t("connections.loading")}</span>}
    {status && error !== "local" && (active ? <>
      <div className="knowledge-line">
        <span role="status" className="knowledge-state" data-state={phase === "connected" ? "ready" : phase === "warning" ? "error" : ""}>
          {t(phase === "scan" ? "feishu.scan" : phase === "occupied" ? "feishu.occupied"
            : status.saved && (phase === "warning" || phase === "failed") ? "connections.retrying" : `connections.${phase}`)}
        </span>
        <button className="scheduled-button scheduled-button--danger" disabled={busy} onClick={() => void perform("disconnect")}>
          {t(!status.saved && (phase === "scan" || phase === "connecting") ? "scheduled.cancel" : "connections.disconnect")}
        </button>
      </div>
      {status.qr && <ScanCode url={status.qr} />}
      <small className="knowledge-state">{status.project}</small>
      {status.sessions.map(item => <button key={item.id} className="connection-target" onClick={() => onOpenSession(item.id)}>
        {t("connections.session")} · {item.name || item.id}
      </button>)}
    </> : <form className="connection-detail" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      void perform(pluginAction ?? "connect", new FormData(form));
      const secret = form.elements.namedItem("appSecret");
      if (secret instanceof HTMLInputElement) secret.value = "";
    }}>
      <span>{t("connections.project")}</span>
      <AppSelect value={cwd} aria-label={t("connections.project")} onValueChange={setRoot} disabled={busy || !projects.size}
        options={[{ value: "", label: t("connections.choose"), disabled: true },
          ...Array.from(projects, ([value, label]) => ({ value, label }))]} />
      {cwd && <small className="knowledge-state">{cwd}</small>}
      <small className="knowledge-state">{t(projects.size ? "feishu.project" : "connections.empty")}</small>
      {!pluginAction && <>
        <AppSelect aria-label={t("feishu.method")} value={manual ? "manual" : "qr"}
          disabled={busy} onValueChange={value => setManual(value === "manual")}
          options={[{ value: "qr", label: t("feishu.qr") }, { value: "manual", label: t("feishu.manual") }]} />
        {manual && <>
          <AppSelect aria-label={t("feishu.region")} value={domain} onValueChange={setDomain} disabled={busy}
            options={[{ value: "feishu", label: t("connections.feishu") }, { value: "lark", label: "Lark" }]} />
          <input className="scheduled-input" aria-label="App ID" name="appId" placeholder="App ID · cli_…" required pattern="cli_[a-zA-Z0-9_\-]+" disabled={busy} />
          <input className="scheduled-input" aria-label="App Secret" name="appSecret" placeholder="App Secret" type="password" autoComplete="new-password" required disabled={busy} />
          <small className="knowledge-state">{t("feishu.events")}</small>
        </>}
      </>}
      {(phase === "failed" || phase === "occupied") &&
        <span role="alert" className="knowledge-state" data-state="error">{t(`feishu.${phase}`)}</span>}
      <div className="knowledge-line">
        <span className="knowledge-state">{t("connections.offline")}</span>
        <button type="submit" className="scheduled-button scheduled-button--primary" disabled={!cwd || busy}>
          {busy ? "…" : t(pluginAction ? `connections.${pluginAction}` : "feishu.connect")}
        </button>
      </div>
    </form>)}
    <p className="scheduled-subtitle">{t("feishu.notice")}</p>
  </article>;
}
