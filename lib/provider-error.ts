import type { AgentMessage, UserMessage } from "./types";

/**
 * What a failed model reply means for the person reading it. The provider's own
 * text stays available in the card; a message no rule knows is "unknown" and is
 * shown as it is, never guessed at.
 */
export type ProviderErrorKind = "rateLimit" | "quota" | "auth" | "model" | "overloaded" | "network" | "unknown";

// A status leads the text ("429 …") or sits in the client's prefix ("OpenAI API error (403): …").
// Order matters: providers answer 429 for an empty balance too, and 403/404 bodies name the model.
const RULES: ReadonlyArray<readonly [ProviderErrorKind, RegExp]> = [
  ["quota", /insufficient[_ ](quota|balance|credit|funds)|quota exceeded|exceeded your current quota|credit balance|payment required|\bbilling\b|usage limit|(^\s*|error \()402\b/i],
  ["rateLimit", /rate[_ -]?limit|too many requests|(^\s*|error \()429\b/i],
  ["model", /model[_ ]not[_ ]found|no such model|unknown model|model\b.{0,80}\b(does not exist|not found|is not available)/i],
  ["auth", /authentication|unauthori[sz]ed|invalid[_ ](x-)?api[_ -]?key|incorrect api key|no api key|token (has )?expired|permission[_ ]denied|(^\s*|error \()40[13]\b/i],
  ["overloaded", /overloaded|service unavailable|bad gateway|gateway time-?out|internal server error|(^\s*|error \()5\d\d\b/i],
  ["network", /fetch failed|network error|connection (error|refused|reset|closed|timed out)|socket hang up|timed? ?out|ECONN\w+|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|terminated$/i],
];

export function classifyProviderError(error: string): ProviderErrorKind {
  return RULES.find(([, pattern]) => pattern.test(error))?.[0] ?? "unknown";
}

/** pi's refusal to start a prompt without a usable model (core/auth-guidance.js). */
export function isMissingModelCredentials(message: string): boolean {
  return /^No (API key found for|model selected)/.test(message);
}

export type FailedTurnRetry =
  | { kind: "resend"; index: number; message: UserMessage }
  | { kind: "continue" };

/** How to try a failed last turn again, or null when the last message is not a failed reply. */
export function planFailedTurnRetry(messages: readonly AgentMessage[]): FailedTurnRetry | null {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || last.stopReason !== "error") return null;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    // A tool already ran: sending the message again would do its work twice.
    if (message.role === "toolResult") return { kind: "continue" };
    if (message.role === "user") return { kind: "resend", index, message };
  }
  return null;
}
