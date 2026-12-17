"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { LOCAL_TEXT } from "@/lib/knowledge-formats";
import { AppSelect } from "../AppSelect";
import type { VisionJob } from "@/lib/knowledge-jobs";
import type { KnowledgeBase, KnowledgeHit, KnowledgeOverview, KnowledgePlan, KnowledgeReport } from "@/lib/knowledge";

interface Props {
  defaultCwd: string | null;
  onBrowseFolder?: () => Promise<string | null>;
  onOpenPlugins?: () => void;
}

class RequestError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(detail);
    this.code = code;
  }
}

async function request<T>(body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/knowledge", {
    signal, cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new RequestError(data.error || "failed", data.detail);
  return data;
}

const button = "scheduled-button";
const primary = "scheduled-button scheduled-button--primary";
const danger = "scheduled-button scheduled-button--danger";

export function KnowledgeView({ defaultCwd, onBrowseFolder, onOpenPlugins }: Props) {
  const { t, locale } = useI18n();
  const root = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<KnowledgeOverview>();
  const [error, setError] = useState<RequestError>();
  const [busy, setBusy] = useState<string | null>("loading");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [plan, setPlan] = useState<KnowledgePlan>();
  const [removing, setRemoving] = useState<string>();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<KnowledgeBase>();
  const [hits, setHits] = useState<KnowledgeHit[]>();
  const [report, setReport] = useState<KnowledgeReport>();
  const [models, setModels] = useState<string[]>([]);
  const [vision, setVision] = useState("");
  const [sample, setSample] = useState("");
  const [editing, setEditing] = useState("");
  const [job, setJob] = useState<VisionJob>();
  const jobKey = "pi-web:knowledge:vision-job";

  function configure(base?: KnowledgeBase) {
    setSample("");
    setEditing(base?.id ?? "new");
    setVision(base?.vision ?? "");
    setPlan(undefined);
    setModels([]);
    void run("models", async () => {
      const result = await request<{ models: string[] }>({ action: "visionModels" });
      setModels(result.models);
    });
  }

  useEffect(() => {
    if (!job?.running) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const next = await request<VisionJob>({ action: "visionStatus", job: job.id });
        if (!active) return;
        setJob(next);
        if (!next.running) {
          sessionStorage.removeItem(jobKey);
          if (next.error) setError(new RequestError(next.error));
          else setNotice("knowledge.visionDone");
          await reload();
        }
      } catch (err) {
        if (active) {
          if (err instanceof RequestError && err.code === "gone") sessionStorage.removeItem(jobKey);
          setError(asError(err));
          setJob(undefined);
        }
      }
    }, 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [job]);

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    const controller = new AbortController();
    request<KnowledgeOverview>(undefined, controller.signal)
      .then(overview => {
        setData(overview);
        const id = sessionStorage.getItem(jobKey);
        if (id) setJob({ id, running: true, total: 0, documents: 0, images: 0, cached: 0, failed: 0, file: "" });
      })
      .catch((err) => { if (!controller.signal.aborted) setError(asError(err)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, []);

  async function run(action: string, task: () => Promise<void>) {
    if (busy) return;
    setError(undefined);
    setNotice("");
    setBusy(action);
    try {
      await task();
    } catch (err) {
      setError(asError(err));
    } finally {
      setBusy(null);
    }
  }

  async function reload() {
    setRemoving(undefined);
    setReport(undefined);
    setHits(undefined);
    setScope(undefined);
    try {
      setData(await request<KnowledgeOverview>());
    } catch (err) {
      setData(undefined);
      throw err;
    }
  }

  function mutate(action: "update" | "remove" | "add", fields: Record<string, unknown>) {
    void run(action, async () => {
      const result = await request<VisionJob>({ action, ...fields });
      setEditing("");
      setVision("");
      setJob(undefined);
      if (fields.vision) {
        sessionStorage.setItem(jobKey, result.id);
        setJob({ ...result, running: true });
        setAdding(false);
        setPlan(undefined);
        return;
      }
      setAdding(false);
      setPlan(undefined);
      setNotice(`knowledge.${action}Done`);
      await reload();
    });
  }

  function resetSource(value: string) {
    setSample("");
    setPlan(undefined);
    setSource(value);
  }

  function selectScope(base?: KnowledgeBase) {
    setHits(undefined);
    setScope(base);
    search.current?.focus();
  }

  const disabled = !!busy || !!job?.running;
  const modeName = (mode: string) => mode === LOCAL_TEXT ? t("knowledge.localText") : mode;
  const visionOptions = <div className="knowledge-vision">
    <AppSelect aria-label={t("knowledge.vision")} disabled={disabled}
      value={vision} placeholder={vision} onValueChange={value => { setSample(""); setVision(value); setPlan(undefined); }}
      options={[{ label: t("knowledge.off"), value: "" }, { value: LOCAL_TEXT, label: modeName(LOCAL_TEXT) }, ...models.map(value => ({ value, label: value }))]} />
    <p className="scheduled-hint">{t("knowledge.privacy")}</p>
    {vision && vision !== LOCAL_TEXT && <button type="button" className={button} disabled={disabled || !models.includes(vision) || (adding && !plan)}
      onClick={() => void run("sample", async () => {
        setSample("");
        const result = await request<{ text: string }>({ action: "visionPreview", vision, confirmVision: true,
          ...(adding ? { source } : { id: editing }) });
        setSample(result.text);
      })}>{t("knowledge.sample")}</button>}
    {sample && <div className="scheduled-notice" role="status" style={{ whiteSpace: "pre-wrap" }}>{sample}</div>}
    {!busy && vision !== LOCAL_TEXT && !models.length && <p className="scheduled-hint">{t("knowledge.error.model")}</p>}
  </div>;
  return (
    <section className="scheduled-view knowledge-view" aria-label={t("sidebar.knowledge")} ref={root} tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        if (!busy) {
          setAdding(false);
          setRemoving(undefined);
        }
      }}>
      <div className="scheduled-shell">
        <header className="scheduled-header">
          <div>
            <h2 className="scheduled-title">{t("sidebar.knowledge")}</h2>
            <p className="scheduled-subtitle">pi-knowledge{data && ` v${data.version} · ${data.profile}`}</p>
          </div>
          <div className="scheduled-actions">
            {onOpenPlugins && <button className={button} disabled={disabled} onClick={onOpenPlugins}>{t("knowledge.plugins")}</button>}
            <button className={button} disabled={disabled} onClick={() => void run("loading", reload)}>{t("knowledge.refresh")}</button>
            {data && !adding && <button className={primary} disabled={disabled} onClick={() => {
              setVision("");
              setEditing("");
              resetSource(defaultCwd ?? "");
              setName("");
              setRemoving(undefined);
              setError(undefined);
              setNotice("");
              setAdding(true);
            }}>+ {t("knowledge.new")}</button>}
          </div>
        </header>
        {busy && <p className="scheduled-hint" role="status">{t(busy === "add" || busy === "update" ? "knowledge.indexingHint" : "scheduled.loading")}</p>}
        {notice && <p className="scheduled-notice" role="status">{t(notice)}</p>}
        {job && <div className="scheduled-notice" role="status">
          <p>{t("knowledge.progress", { done: job.documents, total: job.total, images: job.images, cached: job.cached, failed: job.failed })}</p>
          {job.error && job.file && <p>{job.file}</p>}
          {job.running && <div className="knowledge-line">
            <span>{job.documents === job.total && job.total ? t("knowledge.indexingHint") : job.file}</span>
            <button className={button} onClick={() => void request({ action: "visionCancel", job: job.id }).catch(e => setError(asError(e)))}>{t("scheduled.cancel")}</button>
          </div>}
          {!job.running && job.failed > 0 && <p>{t("knowledge.retry")}</p>}
        </div>}
        {error && <div className="scheduled-error" role="alert">
          {t(`knowledge.error.${error.code}`)} {error.message}
          {!onOpenPlugins && ["missing", "disabled", "incompatible"].includes(error.code) &&
            <p className="scheduled-hint">{t("knowledge.needProject")}</p>}
        </div>}
        {data && (adding ? (
          <form className="knowledge-panel" onSubmit={(event) => {
            event.preventDefault();
            if (plan) mutate("add", { name, source, mirrored: !!plan.issues?.length || !!vision, vision, confirmVision: !!vision });
            else void run("plan", async () => setPlan(await request<KnowledgePlan>({ action: "plan", source, vision })));
          }}>
            <h3>{t("knowledge.new")}</h3>
            <label className="scheduled-field">
              {t("knowledge.name")}
              <input className="scheduled-input" required maxLength={128} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="knowledge-line">
              <label htmlFor="knowledge-source">{t("knowledge.source")}</label>
              {onBrowseFolder && <button className={button} type="button" disabled={disabled} onClick={() => void run("browse", async () => {
                const folder = await onBrowseFolder();
                if (folder) resetSource(folder);
              })}>{t("scheduled.browse")}</button>}
            </div>
            <textarea id="knowledge-source" className="scheduled-input scheduled-textarea" required maxLength={100000} rows={4}
              disabled={disabled} value={source} onChange={(e) => resetSource(e.target.value)} aria-describedby="knowledge-hint" />
            <p className="scheduled-hint" id="knowledge-hint">{t("knowledge.sourceHint")}</p>
            {editing === "new" ? visionOptions : <button type="button" className={button} disabled={disabled}
              onClick={() => configure()}>{t("knowledge.vision")}</button>}
            {vision && plan && <p className="scheduled-notice">{t("knowledge.documents", { count: plan.documents ?? 0 })} · {modeName(vision)}</p>}
            {plan && <p className="scheduled-notice" role="status">
              {t(`knowledge.type.${plan.source_type}`)} · {plan.source_type === "url" ? t("knowledge.urlPlan") : plan.scannable_files
                ? t("knowledge.plan", { count: plan.scannable_files, bytes: plan.scannable_bytes.toLocaleString(locale) })
                : t("knowledge.unreadable")}
            </p>}
            {!!plan?.issues?.length && <div className="scheduled-notice">
              <strong>{t("knowledge.copy")}</strong>
              <p>{t("knowledge.copyHint")}</p>
              <details>
                <summary>{t("knowledge.blocked", { count: plan.issues.length })}</summary>
                {plan.issues.map(({ path, account }) => <p key={path + account}>{account} · {path}</p>)}
              </details>
            </div>}
            {!!plan?.oversized && <details open className="scheduled-notice">
              <summary>{t("knowledge.large", { count: plan.oversized })}</summary>
              {plan.samples?.map(path => <p key={path}>{path}</p>)}
            </details>}
            <div className="scheduled-actions">
              <button className={primary} disabled={disabled || !name.trim() || !source.trim() || plan?.scannable_files === 0}>
                {t(plan && vision ? "knowledge.enhance" : plan?.issues?.length ? "knowledge.createCopy" : plan ? "knowledge.create" : "knowledge.preview")}
              </button>
              <button type="button" className={button} disabled={disabled} onClick={() => { setAdding(false); setError(undefined); }}>{t("scheduled.cancel")}</button>
            </div>
          </form>
        ) : (
          <>
            {data.bases.length > 0 && <form className="knowledge-search" onSubmit={(event) => {
              event.preventDefault();
              setHits(undefined);
              void run("search", async () => {
                const response = await request<{ results: KnowledgeHit[] }>({ action: "search", query, id: scope?.id });
                setHits(response.results);
              });
            }}>
              {scope && <button type="button" className={button} disabled={disabled} onClick={() => selectScope()} aria-label={t("knowledge.all")}>{scope.name} ×</button>}
              <input type="search" className="scheduled-input" ref={search} maxLength={2000} placeholder={t(scope ? "knowledge.query" : "knowledge.all")}
                aria-label={t("knowledge.query")} value={query} disabled={disabled} onChange={(e) => { setQuery(e.target.value); setHits(undefined); }} />
              <button className={primary} disabled={disabled || !query.trim()}>{t("knowledge.search")}</button>
            </form>}
            {hits && <div className="knowledge-panel">
              <div className="knowledge-line">
                <h3>{t(hits.length ? "knowledge.results" : "knowledge.noResults")}</h3>
                <button className="scheduled-back" onClick={() => setHits(undefined)}>{t("knowledge.close")}</button>
              </div>
              {hits.map((hit, index) => <article className="knowledge-hit" key={index}>
                <strong>{hit.kb_name}</strong>
                <p className="scheduled-hint">{hit.file_path} · {hit.start_line}–{hit.end_line}</p>
                <pre>{hit.snippet}</pre>
              </article>)}
            </div>}
            <div className="knowledge-line">
              <h3>{t("knowledge.count", { count: data.bases.length })}</h3>
              <button className={button} disabled={disabled} onClick={() => {
                if (report) setReport(undefined);
                else void run("doctor", async () => setReport(await request<KnowledgeReport>({ action: "doctor" })));
              }}>{t(report ? "knowledge.hideReport" : "knowledge.doctor")}</button>
            </div>
            {report && <div className="knowledge-panel" role="status">
              <h3>{t("knowledge.score", { score: report.health_score })}</h3>
              {report.issues.map((issue, i) => <div key={i}>
                <strong>{issue.kb_name}</strong> {issue.message}
                <p className="scheduled-hint">{issue.action}</p>
              </div>)}
            </div>}
            {!data.bases.length && <div className="scheduled-empty">
              <h3>{t("knowledge.empty")}</h3>
              <p>{t("knowledge.emptyHint")}</p>
            </div>}
            <ul className="scheduled-list">
              {data.bases.map((base) => <li className="knowledge-panel" key={base.id}>
                <div className="knowledge-line">
                  <h3>{base.name}</h3>
                  <span className="knowledge-state" data-state={base.status}>{t(`knowledge.status.${base.status}`)}</span>
                </div>
                <p className="scheduled-hint">{base.mirrored ? t("knowledge.original") : t(`knowledge.type.${base.source_type}`)}{base.source_path && ` · ${base.source_path}`}</p>
                <div className="knowledge-line">
                  <div>
                    {t("knowledge.stats", { files: base.file_count, chunks: base.chunk_count })}
                    <p className="scheduled-hint">{base.embedding_model}{base.indexed_at > 0 && ` · ${new Date(base.indexed_at).toLocaleString(locale)}`}</p>
                  </div>
                  <div className="scheduled-actions">
                    <button className={button} disabled={disabled} onClick={() => selectScope(base)}>{t("knowledge.searchHere")}</button>
                    {base.source_path && base.source_type !== "text" && <button className={button} disabled={disabled || base.status === "indexing"}
                      onClick={() => base.vision ? configure(base) : mutate("update", { id: base.id })}>{t(base.mirrored ? "knowledge.sync" : "knowledge.update")}</button>}
                    {base.mirrored && !base.vision && <button className={button} disabled={disabled || base.status === "indexing"}
                      onClick={() => configure(base)}>{t("knowledge.vision")}</button>}
                    <button className={danger} disabled={disabled || base.status === "indexing"} onClick={() => setRemoving(base.id)}>{t("scheduled.delete")}</button>
                  </div>
                </div>
                {base.vision && <p className="scheduled-hint">{t("knowledge.vision")} · {modeName(base.vision)}</p>}
                {editing === base.id && <div className="knowledge-panel">
                  {visionOptions}
                  <div className="scheduled-actions">
                    <button className={button} disabled={disabled} onClick={() => setEditing("")}>{t("scheduled.cancel")}</button>
                    <button className={primary} disabled={disabled || (!!vision && vision !== LOCAL_TEXT && !models.includes(vision))}
                      onClick={() => mutate("update", { id: base.id, mirrored: true, vision, confirmVision: !!vision, disableVision: !vision })}>
                      {t(vision ? "knowledge.enhance" : "knowledge.sync")}
                    </button>
                  </div>
                </div>}
                {removing === base.id && <div className="knowledge-line scheduled-notice" role="group" aria-label={t("knowledge.remove")}>
                  <span>{t("knowledge.confirm", { name: base.name })}</span>
                  {base.mirrored && <span>{t("knowledge.removeCopy")}</span>}
                  <div className="scheduled-actions">
                    <button className={button} disabled={disabled} onClick={() => setRemoving(undefined)}>{t("scheduled.cancel")}</button>
                    <button className={danger} disabled={disabled} onClick={() => mutate("remove", { id: base.id, confirm: true })}>{t("knowledge.remove")}</button>
                  </div>
                </div>}
              </li>)}
            </ul>
          </>
        ))}
      </div>
    </section>
  );
}

function asError(error: unknown) {
  return error instanceof RequestError ? error : new RequestError("failed", error instanceof Error ? error.message : undefined);
}
