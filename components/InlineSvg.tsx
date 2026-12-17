"use client";

import { useEffect, useMemo, useState } from "react";
import { isPathInside, resolveLocalFileHref } from "@/lib/file-links";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { extractReportGraphic, type ReportGraphic, type ReportLegendRow } from "@/lib/report-diagram";
import { useI18n } from "@/hooks/useI18n";
import { downloadUrlAsFile } from "@/lib/desktop-native";
import { defaultThemeKit, themeKitSvgSource, usesThemeKit } from "@/lib/preview-theme-kit";
import { svgImageSource } from "./artifacts/artifacts-helpers";
import { ImagePreview } from "./ImagePreview";
import { CodeBlock } from "./MermaidBlock";

// Older replies sometimes supplied only an HTML report. Show its static chart
// through the same inert image path. Never mount the HTML or run its scripts.
export function linkedReportPath(markdown: string, cwd: string) {
  for (const match of markdown.matchAll(/`([^`\r\n]+\.html?)`|\]\(([^)\r\n]+\.html?)\)/gi)) {
    const path = resolveLocalFileHref(match[1] ?? match[2], cwd);
    if (path && isPathInside(path, cwd)) return path;
  }
  return null;
}

export function reportDiagramPath(markdown: string, cwd: string) {
  if (!/(?:[饼餅柱条條线線泡点點环環形状狀][图圖]|图表|圖表|chart|diagram)/i.test(markdown)
    || /(?:`{3,}|~{3,})|:::artifact|!\[/.test(markdown)) return null;
  return linkedReportPath(markdown, cwd);
}

function useReportGraphic(path?: string | null, matchCode?: string) {
  const [image, setImage] = useState<ReportGraphic & { path: string; matchCode?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void fetch(`/api/files/${encodeFilePathForApi(path)}?type=read`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const { content } = await response.json();
        if (typeof content !== "string" || controller.signal.aborted) return;
        const graphic = extractReportGraphic(content, matchCode);
        if (graphic) setImage({ path, matchCode, ...graphic });
      }).catch(() => { /* Missing historical report: leave its original link alone. */ });
    return () => controller.abort();
  }, [path, matchCode]);
  return image && image.path === path && image.matchCode === matchCode ? image : null;
}

export function ReportDiagram({ markdown, cwd }: { markdown: string; cwd: string }) {
  const image = useReportGraphic(reportDiagramPath(markdown, cwd));
  return image ? <InlineSvg code={image.code} legend={image.legend} /> : null;
}

// A standalone image cannot inherit page variables. Even a simple .box + .t
// diagram needs both fills or the text and rectangle will both default to black.
function diagramSource(code: string) {
  const kit = usesThemeKit(code) || (/\bclass=["']box["']/.test(code) && /\bclass=["']t["']/.test(code));
  return svgImageSource(themeKitSvgSource(code, defaultThemeKit("light"), kit));
}

export function InlineSvg({ code, title, isStreaming, legend: suppliedLegend, reportPath }: {
  code: string; title?: string; isStreaming?: boolean; legend?: ReportLegendRow[]; reportPath?: string | null;
}) {
  const report = useReportGraphic(reportPath, code);
  const legend = suppliedLegend ?? report?.legend;
  const { t } = useI18n();
  const [source, setSource] = useState(false);
  const [failed, setFailed] = useState<string>();
  const pending = isStreaming && !/<\/svg>\s*$/i.test(code);
  const src = useMemo(() => pending ? null : diagramSource(code), [code, pending]);
  if (!src) return <div className="inline-svg-pending" role="status">{t("artifacts.generating")}</div>;
  const label = title || t("i18n.svgImage");
  if (source || failed === src) {
    const action = failed === src ? <span role="alert">{t("i18n.invalidSvg")}</span> : (
      <button className="markdown-code-action" type="button" onClick={() => setSource(false)}>{t("i18n.preview")}</button>
    );
    return <CodeBlock code={code} lang="svg" headerAction={action} />;
  }
  return (
    <div className="inline-svg" dir="ltr">
      <div className={legend?.length ? "inline-svg-with-legend" : undefined}>
        <ImagePreview src={src} alt={label} className="inline-svg-preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="svg-block-image" src={src} alt={label} onError={() => setFailed(src)} />
        </ImagePreview>
        {!!legend?.length && (
          <div className="inline-svg-legend" role="list">
            {legend.map(({ color, label, value, total }, index) => (
              <div key={index} role="listitem" className={total ? "is-total" : undefined}>
                {color && <span aria-hidden="true" style={{ backgroundColor: color }} />}
                <bdi>{label}</bdi>
                {value && <bdi>{value}</bdi>}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="markdown-code-actions">
        <button type="button" className="markdown-code-action" onClick={() => setSource(true)}>{t("i18n.source")}</button>
        <button type="button" className="markdown-code-action" onClick={() => void downloadUrlAsFile(src, "image.svg").catch(() => {})}>
          {t("preview.download")}
        </button>
      </div>
    </div>
  );
}
