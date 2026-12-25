"use client";

import { useI18n } from "@/hooks/useI18n";
import { classifyProviderError } from "@/lib/provider-error";

/** A reply the model provider failed: what happened, what to do, and the provider's own words. */
export function ProviderErrorCard({ error, spaced, onRetry, retryContinues, onOpenModelSettings }: {
  error: string;
  /** The reply has content above the card. */
  spaced: boolean;
  onRetry?: () => void;
  /** Tools already ran in this turn: the button continues it instead of sending it again. */
  retryContinues?: boolean;
  onOpenModelSettings?: () => void;
}) {
  const { t } = useI18n();
  const kind = classifyProviderError(error);
  // Waiting does not fix these three; the settings do, so that button leads.
  const settingsFirst = kind === "auth" || kind === "quota" || kind === "model";
  const retry = onRetry && (
    <button key="retry" type="button" className="provider-error-action" onClick={onRetry}>{t(retryContinues ? "chat.error.continue" : "chat.error.retry")}</button>
  );
  const settings = settingsFirst && onOpenModelSettings && (
    <button key="settings" type="button" className="provider-error-action" onClick={onOpenModelSettings}>{t("chat.error.modelSettings")}</button>
  );
  return (
    <div role="alert" className="provider-error-card" data-kind={kind} style={{ marginTop: spaced ? 8 : 0 }}>
      <div className="provider-error-title">{t(`chat.error.${kind}.title`)}</div>
      {kind === "unknown"
        ? <div className="provider-error-raw">{error}</div>
        : (
          <>
            <div className="provider-error-body">{t(`chat.error.${kind}.body`)}</div>
            <details className="provider-error-details">
              <summary>{t("chat.error.details")}</summary>
              <div className="provider-error-raw">{error}</div>
            </details>
          </>
        )}
      {(retry || settings) && <div className="provider-error-actions">{settings}{retry}</div>}
    </div>
  );
}
