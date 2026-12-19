"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { imageSource } from "@/lib/result-image";
import { loadFigure, readFigures, type ReferenceFigure } from "@/lib/knowledge-reference";
import type { AgentMessage, ImageContent } from "@/lib/types";
import { ImagePreview } from "../ImagePreview";

function Figure({ id, item, title, saved }: { id: string; item: ReferenceFigure; title: string; saved?: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);
  const [url, setUrl] = useState<string | null>();
  const src = saved || url;
  useEffect(() => {
    if (saved || !ref.current) return;
    const stop = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void loadFigure(id, item, stop.signal).then(image => {
        if (!stop.signal.aborted) setUrl(image.previewUrl);
      }).catch(() => { if (!stop.signal.aborted) setUrl(null); });
    });
    observer.observe(ref.current);
    return () => { observer.disconnect(); stop.abort(); };
  }, [id, item, saved]);
  return <figure ref={ref}>
    {src ? <ImagePreview src={src} alt={title}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={title} />
    </ImagePreview> : <span>{t(url === null ? "knowledge.imageGone" : "scheduled.loading")}</span>}
    <figcaption>{title}</figcaption>
  </figure>;
}

export const KnowledgeFigures = memo(function KnowledgeFigures({ message, text }: { message: AgentMessage; text: string }) {
  const { t } = useI18n();
  const ref = readFigures(text);
  if (!ref || message.role !== "user") return null;
  const images = typeof message.content === "string" ? [] :
    message.content.filter((b): b is ImageContent => b.type === "image");
  const sent = ref.sent && images.length === ref.sent + ref.userCount ? images.slice(-ref.sent) : [];
  return <section className="knowledge-figures">
    <div>{t(sent.length ? "knowledge.sentFigures" : "knowledge.figures")}</div>
    <div>{ref.figures.map((item, i) => <Figure key={ref.id + item.token} id={ref.id} item={item}
      saved={sent[i] ? imageSource(sent[i]) : undefined}
      title={[t("knowledge.figure", { n: i + 1 }), item.path, item.label].filter(Boolean).join(" · ")} />)}</div>
  </section>;
});
