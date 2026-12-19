"use client";

import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";
import { useI18n } from "@/hooks/useI18n";
import { AppSelect } from "./AppSelect";
import { getProjectDisplayNames } from "@/lib/project-display";
import type { SessionInfo } from "@/lib/types";
import type { PluginPackageInfo, PluginsResponse } from "@/lib/api-types";
import { isWechatSource, WECHAT_SOURCE, type WechatConnection } from "@/lib/wechat-connection";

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
              <span role="status" className="knowledge-state" data-state={c.phase === "connected" ? "ready" : c.phase === "warning" ? "error" : ""}>{t(`connections.${c.phase}`)}</span>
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
      {(["feishu", "ding"] as const).map(key => <article key={key} className="knowledge-panel">
        <div className="knowledge-line">
          <h3>{t(`connections.${key}`)}</h3>
          <span className="knowledge-state">{t("connections.future")}</span>
        </div>
      </article>)}
    </div>
  </section>;
}
