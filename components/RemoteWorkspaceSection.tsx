"use client";

import { useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { APP_PREF_KEYS, getPrefJson, setPrefJson } from "@/lib/app-prefs";
import { openRemoteWorkspace } from "@/lib/desktop-native";
import { isTauriDesktop } from "@/lib/desktop-updater";
import { readRemoteWorkspaces, remoteOrigin, type RemoteWorkspace } from "@/lib/remote-workspaces";
import { ConfigButton } from "./SettingsUi";

export function RemoteWorkspaceSection() {
  return isTauriDesktop() ? <Connections /> : null;
}

function Connections() {
  const { t } = useI18n();
  const [items, setItems] = useState(() => readRemoteWorkspaces(getPrefJson(APP_PREF_KEYS.remoteWorkspaces)));
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState("");
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");

  function save(next: RemoteWorkspace[]) {
    setPrefJson(APP_PREF_KEYS.remoteWorkspaces, next);
    setItems(next);
    setRemoving("");
    setError("");
  }

  async function connect(item: RemoteWorkspace) {
    setBusy(item.id);
    setError("");
    try {
      setError(await openRemoteWorkspace(item) ?? "");
    } catch {
      setError("failed");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="settings-general-section">
      <h3 className="settings-general-heading">{t("remoteWorkspace.title")}</h3>
      <p className="settings-general-description">{t("remoteWorkspace.description")}</p>
      {items.map(item => (
        <div key={item.id} className="remote-access-step">
          <strong className="settings-option-title">{item.name}</strong>
          <span className="settings-option-hint">{item.origin}</span>
          {removing === item.id && <span className="settings-option-hint">{t("remoteWorkspace.confirm")}</span>}
          <div className="network-proxy-actions">
            {removing === item.id ? <>
              <ConfigButton size="small" onClick={() => setRemoving("")}>{t("remoteWorkspace.cancel")}</ConfigButton>
              <ConfigButton size="small" variant="danger" onClick={() => save(items.filter(i => i.id !== item.id))}>
                {t("remoteWorkspace.remove")}
              </ConfigButton>
            </> : <>
              <ConfigButton size="small" disabled={!!busy} onClick={() => void connect(item)}>
                {t(busy === item.id ? "remoteWorkspace.busy" : "remoteWorkspace.connect")}
              </ConfigButton>
              <ConfigButton size="small" variant="ghost" disabled={!!busy} onClick={() => setRemoving(item.id)}>
                {t("remoteWorkspace.remove")}
              </ConfigButton>
            </>}
          </div>
        </div>
      ))}
      <form className="remote-access-step" onSubmit={event => {
        event.preventDefault();
        const origin = remoteOrigin(address);
        if (!origin || !name.trim()) return setError("invalid");
        save([...items, { id: crypto.randomUUID().replaceAll("-", ""), name: name.trim(), origin }]);
        setName("");
        setAddress("");
      }}>
        <label className="settings-option-hint">
          {t("remoteWorkspace.name")}
          <input className="mcp-add-input" required maxLength={64} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className="settings-option-hint">
          {t("remoteWorkspace.address")}
          <input className="mcp-add-input" required placeholder="https://pi.example.com" autoComplete="off"
            value={address} onChange={e => setAddress(e.target.value)} />
        </label>
        <div className="network-proxy-actions">
          <ConfigButton type="submit" disabled={!!busy || !name.trim() || !address.trim()}>{t("remoteWorkspace.save")}</ConfigButton>
        </div>
      </form>
      {error && <p role="alert" className="settings-general-error">{t("remoteWorkspace." + error)}</p>}
    </section>
  );
}
