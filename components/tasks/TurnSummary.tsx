"use client";

import { useImperativeHandle, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";
import { formatStepSeconds } from "@/lib/tool-step-groups";
import dynamic from "next/dynamic";
import { nextUnseen, type summarizeTurn } from "./turn-summary";

const ReviewFiles = dynamic(() => import("./ReviewFiles"), { ssr: false });

export interface ReviewTarget {
  openDiff: (path: string) => void;
  slot: HTMLElement | null;
  shortcutSlot: HTMLElement | null;
  refreshKey: number;
  openReview: (count: number) => void;
  onOverview: () => void;
}

interface Props {
  summary: NonNullable<ReturnType<typeof summarizeTurn>>;
  review: ReviewTarget;
  openRef?: Ref<(path: string) => void>;
  reviewing: boolean;
  onReview: () => void;
  cwd: string;
}

/** Mounted once per final entry. The viewer can switch tabs without losing checks. */
export function TurnSummary({ summary, review, cwd, openRef, reviewing, onReview }: Props) {
  const { t } = useI18n();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const { files, elapsed, cost, reports } = summary;
  const paths = files.map(file => file.filePath);
  const [active, setActive] = useState(paths[0]);
  const [showReports, setShowReports] = useState(false);
  const latest = reports.at(-1);
  const issue = summary.reason === "error" || summary.failed > 0 || reports.some(report => report.error || report.failed || report.cancelled);
  const tone = issue ? "error" : summary.reason !== "stop" || summary.missing ? "warning" : "complete";
  const next = nextUnseen(paths, seen, active);
  const remaining = nextUnseen(paths, seen);
  const progress = t("review.progress", { count: seen.size, total: paths.length });
  const unknown = t("i18n.unknown");
  function open(path: string) {
    onReview();
    setActive(path);
    review.openReview(paths.length);
  }
  useImperativeHandle(openRef, () => open);
  function toggle(path: string) {
    setActive(path);
    setSeen(previous => {
      const updated = new Set(previous);
      if (updated.has(path)) updated.delete(path);
      else updated.add(path);
      return updated;
    });
  }
  return (
    <section className="turn-summary" aria-label={t("review.title")}>
      <div className="turn-summary-heading">
        <strong>{t("review.title")}</strong>
        <small>{t("session.toolCalls")} · {summary.executed}</small>
        {summary.failed > 0 && <small className="has-failures">{t("review.failures")} · {summary.failed}</small>}
        <span data-tone={tone}>{t(summary.reason !== "stop" ? `review.${summary.reason}` : tone === "complete" ? "review.finished" : "review.check")}</span>
        {summary.missing > 0 && <span>{t("review.missing", { count: summary.missing })}</span>}
      </div>
      <dl>
        <div><dt>{t("execution.files")}</dt><dd>{paths.length}</dd></div>
        <div><dt>{t("review.latestTests")}</dt><dd className={latest?.failed || latest?.error ? "has-failures" : undefined}>
          {latest ? `${latest.passed} / ${latest.total}` : t("review.noReport")}
        </dd></div>
        <div><dt>{t("tasks.calendar.duration")}</dt><dd>{elapsed == null ? unknown : elapsed < 1000 ? `${elapsed} ms` : formatStepSeconds(Math.round(elapsed / 1000))}</dd></div>
        <div><dt>{t("review.modelCost")}</dt><dd>{cost == null ? unknown : cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`}</dd></div>
      </dl>
      {(paths.length > 0 || latest) && (
        <div className="turn-review-actions">
          {paths.length > 0 && (
            <button className="native-button native-button-primary" type="button" onClick={() => open(remaining ?? paths[0])}>
              {t(!remaining ? "review.revisit" : seen.size ? "review.continue" : "review.start")}
            </button>
          )}
          {latest && <button className="native-button" type="button" aria-expanded={showReports} onClick={() => setShowReports(!showReports)}>
            {t("review.reports", { count: reports.length })}
          </button>}
          {seen.size > 0 && <span>{progress}</span>}
        </div>
      )}
      {latest && showReports && (
        <div className="turn-test-reports">
          {reports.map((report, i) => (
            <p key={report.id}>{report.runner} #{i + 1} · {t("review.reportCounts", { passed: report.passed, failed: report.failed, skipped: report.skipped, cancelled: report.cancelled })}
              {report.error && <strong> · {t("review.commandError")}</strong>}
            </p>
          ))}
        </div>
      )}
      {reviewing && review.slot && paths.includes(active) && createPortal(
        <ReviewFiles files={files} changes={summary.changes} cwd={cwd} review={review} seen={seen} progress={progress}
          active={active} next={next} onNext={setActive} onToggle={toggle} />,
        review.slot,
      )}
    </section>
  );
}
