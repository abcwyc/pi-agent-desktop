"use client";

import { useI18n } from "@/hooks/useI18n";
import { formatRelativeTime } from "@/lib/i18n/format";
import type { RecentWork } from "./recent-work";

interface Props {
  /** Folder the new session will run in; its last segment names the project. */
  cwd?: string | null;
  /** Chats have no project, so they get the chat subtitle. */
  isChat: boolean;
}

export function NewSessionWelcome({ cwd, isChat }: Props) {
  const { t } = useI18n();
  const project = cwd?.split(/[\\/]/).filter(Boolean).pop();

  return (
    <div className="new-session-welcome">
      <svg className="welcome-wave" viewBox="0 0 520 80" fill="none" stroke="currentColor" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <path key={i} opacity={0.12 + i * 0.014}
            d={`M2 62 C96 ${62 + i / 2} 128 ${12 + i * 3} 207 ${47 + i} S315 ${-48 + i * 5} 386 ${35 + i * 1.4} Q436 ${76 - i / 2} 518 62`} />
        ))}
      </svg>
      <h1 className="new-session-welcome-title">{t("welcome.title")}</h1>
      <p className="new-session-welcome-subtitle">
        {isChat || !project
          ? t("welcome.subtitleChat")
          : t("welcome.subtitleProject", { project })}
      </p>
    </div>
  );
}

export function RecentSessions({ items, onOpen }: { items: RecentWork["items"]; onOpen: (id: string) => void }) {
  const { t, locale } = useI18n();
  if (!items.length) return null;
  return (
    <section className="new-session-recent" aria-label={t("welcome.recentTitle")}>
      <h2>{t("welcome.recentTitle")}</h2>
      {items.map(({ id, title, state, modified }) => (
        <button key={id} type="button" onClick={() => onOpen(id)} data-state={state}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.4-5A9 9 0 1 1 21 11.5Z" />
          </svg>
          <span dir="auto" title={title}>{title}</span>
          <small>{state === "idle" ? formatRelativeTime(modified, locale) : t(`tasks.section.${state}`)}</small>
        </button>
      ))}
    </section>
  );
}

const starters = {
  project: [
    ["overview", "M3 6h7l2 2h9v11H3zM3 11h18"],
    ["review", "M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M7 11l2 2 5-5"],
    ["test", "M9 3h6m-5 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8"],
  ],
  chat: [
    ["outline", "M4 5h16M4 10h12M4 15h16M4 20h9"],
    ["compare", "M3 5h7v14H3zM14 5h7v14h-7z"],
    ["write", "M4 16 17 3l4 4-13 13-5 1zM14 6l4 4"],
  ],
} as const;

/** These are editable starting points, not commands or tool grants. */
export function ComposerStarters({ project, onPick }: { project: boolean; onPick: (text: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="composer-starters" role="group" aria-label={t("welcome.starters")}>
      {starters[project ? "project" : "chat"].map(([key, path]) => {
        const prompt = t(`welcome.${key}Prompt`);
        return (
          <button type="button" key={key} title={prompt} onClick={() => onPick(prompt)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={path} />
            </svg>
            {t(`welcome.${key}`)}
          </button>
        );
      })}
    </div>
  );
}
